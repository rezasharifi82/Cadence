import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const BASE_URL = (process.env.CADENCE_URL || 'https://cadence.sharifi-mohammadreza2002.workers.dev').replace(/\/+$/, '');
const CHROME_BIN = process.env.CHROME_BIN || '/usr/bin/google-chrome';

function readPin() {
  if (process.env.APP_PIN?.trim()) return process.env.APP_PIN.trim();
  const devVarsPath = resolve(process.cwd(), '.dev.vars');
  if (!existsSync(devVarsPath)) {
    throw new Error('APP_PIN not set in env and .dev.vars not found.');
  }
  const line = readFileSync(devVarsPath, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith('APP_PIN='));
  const val = line ? line.slice('APP_PIN='.length).trim() : '';
  if (!val) throw new Error('APP_PIN missing from .dev.vars.');
  return val;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForDevToolsPort(chromeProc, timeoutMs = 15000) {
  return new Promise((resolvePort, rejectPort) => {
    let stderr = '';
    const timer = setTimeout(() => {
      rejectPort(new Error(`Timed out waiting for Chrome DevTools port. stderr:\n${stderr}`));
    }, timeoutMs);

    const onData = (chunk) => {
      stderr += chunk.toString('utf8');
      const match = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (match) {
        clearTimeout(timer);
        chromeProc.stderr.off('data', onData);
        resolvePort(Number(match[1]));
      }
    };

    chromeProc.stderr.on('data', onData);
    chromeProc.once('exit', (code) => {
      clearTimeout(timer);
      rejectPort(new Error(`Chrome exited early (code=${code}). stderr:\n${stderr}`));
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    await new Promise((resolveOpen, rejectOpen) => {
      this.ws.addEventListener('open', () => resolveOpen(), { once: true });
      this.ws.addEventListener('error', (e) => rejectOpen(new Error(`WebSocket error: ${e.message || e.type}`)), {
        once: true,
      });
    });

    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject: rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Runtime.evaluate error',
      );
    }
    return res.result?.value;
  }

  close() {
    this.ws.close();
  }
}

async function waitFor(cdp, expression, label, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await cdp.eval(`Boolean(${expression})`);
    if (ok) return;
    await sleep(200);
  }
  const snippet = await cdp.eval('(document.body?.innerText || "").slice(0, 300)');
  throw new Error(`Timed out waiting for ${label}. Page text: ${JSON.stringify(snippet)}`);
}

async function main() {
  console.log(`Cadence headless Chrome E2E -> ${BASE_URL}\n`);
  const pin = readPin();
  assert(existsSync(CHROME_BIN), `Chrome binary not found at ${CHROME_BIN}`);

  const profileDir = mkdtempSync(join(tmpdir(), 'cadence-chrome-'));
  const chrome = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  const exceptions = [];
  const serverErrors = [];
  let cdp;

  try {
    const port = await waitForDevToolsPort(chrome);
    const listRes = await fetch(`http://127.0.0.1:${port}/json/list`);
    const targets = await listRes.json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    assert(pageTarget?.webSocketDebuggerUrl, 'No DevTools page target found');

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Console.enable');

    cdp.on('Runtime.exceptionThrown', (params) => {
      const desc =
        params.exceptionDetails?.exception?.description ||
        params.exceptionDetails?.text ||
        'Unknown runtime exception';
      exceptions.push(desc);
    });
    cdp.on('Network.responseReceived', (params) => {
      if (params.response?.status >= 500) {
        serverErrors.push(`${params.response.status} ${params.response.url}`);
      }
    });

    // Step 1: Load app & verify PIN login screen
    await cdp.send('Page.navigate', { url: BASE_URL });
    await waitFor(cdp, `document.querySelector('#pin-input')`, 'PIN login form');
    console.log('[PASS] 1. Loaded app & verified PIN login screen');

    // Step 2: Fill PIN using React-compatible native setter & submit
    const filled = await cdp.eval(`
      (() => {
        const input = document.querySelector('#pin-input');
        if (!input) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, ${JSON.stringify(pin)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        const btn = document.querySelector('form button[type="submit"]');
        if (!btn) return false;
        btn.click();
        return true;
      })()
    `);
    assert(filled, 'Failed to fill or submit PIN login form');
    await waitFor(cdp, `document.querySelector('nav')`, 'authenticated navigation bar');
    console.log('[PASS] 2. Signed in via PIN form & authenticated shell mounted');

    // Step 3: Navigate all 7 tabs in order
    const tabs = ['Today', 'Chat', 'Tasks', 'Week', 'Wrapped', 'Accuracy', 'Settings'];
    for (const label of tabs) {
      const clicked = await cdp.eval(`
        (() => {
          const btn = Array.from(document.querySelectorAll('nav button')).find(
            (b) => (b.textContent || '').trim() === ${JSON.stringify(label)},
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()
      `);
      assert(clicked, `Nav button "${label}" not found`);
      await sleep(350);
      await waitFor(
        cdp,
        `(() => {
          const main = document.querySelector('main');
          if (!main) return false;
          const text = (main.innerText || '').trim();
          return text.length > 0 && !/Loading (today|settings|tasks|accuracy|week|wrapped)/i.test(text);
        })()`,
        `${label} screen content`,
        20000,
      );
      console.log(`[PASS] 3.${tabs.indexOf(label) + 1} Tab "${label}" rendered cleanly`);
    }

    // Step 4: Verify Settings -> Connections displays exact OAuth callback URI
    const expectedUri = `${BASE_URL}/api/connections/oauth/callback`;
    await waitFor(
      cdp,
      `(() => {
        const text = document.body?.textContent || '';
        return text.includes('Connections') && text.includes(${JSON.stringify(expectedUri)});
      })()`,
      `Settings OAuth redirect URI (${expectedUri})`,
      15000,
    );
    console.log(`[PASS] 4. Settings displays exact OAuth callback URI (${expectedUri})`);

    // Step 5: Check zero uncaught exceptions and zero 5xx responses
    assert(exceptions.length === 0, `Uncaught JS exceptions:\n${exceptions.join('\n')}`);
    assert(serverErrors.length === 0, `HTTP 5xx responses:\n${serverErrors.join('\n')}`);
    console.log('[PASS] 5. Zero uncaught JS exceptions & zero HTTP 5xx responses');

    console.log('\nSummary: All headless Chrome E2E checks passed.');
  } finally {
    if (cdp) {
      try {
        cdp.close();
      } catch {}
    }
    try {
      chrome.kill('SIGTERM');
    } catch {}
    await sleep(300);
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error('[FAIL]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
