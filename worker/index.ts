import { Hono } from 'hono';
import type { AppVariables, Env } from './types';
import { authRoutes } from './routes/auth';
import { settingsRoutes } from './routes/settings';
import { chatRoutes } from './routes/chat';
import { taskRoutes } from './routes/tasks';
import { accuracyRoutes } from './routes/accuracy';
import { connectionRoutes } from './routes/connections';
import { mappingRoutes } from './routes/mappings';
import { toolRoutes } from './routes/tools';
import { gmailRoutes } from './routes/gmail';
import { fileRoutes } from './routes/files';
import { briefRoutes } from './routes/briefs';
import { pushRoutes } from './routes/push';
import { calendarRoutes } from './routes/calendar';
import { runScheduledCron } from './cron/scheduler';
import { buildAssetLinks, DEFAULT_ANDROID_PACKAGE_ID } from './lib/assetlinks';
import { err, ok } from './lib/response';

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.get('/api/health', async (c) => {
  try {
    await c.env.DB.prepare('SELECT 1 AS alive').first();
    return ok(c, { status: 'ok', d1: true, ts: new Date().toISOString() });
  } catch (e) {
    console.error('Health check failed:', e);
    return err(c, 'Database unavailable', 503);
  }
});

app.route('/', authRoutes);
app.route('/', settingsRoutes);
app.route('/', chatRoutes);
app.route('/', taskRoutes);
app.route('/', accuracyRoutes);
app.route('/', connectionRoutes);
app.route('/', mappingRoutes);
app.route('/', toolRoutes);
app.route('/', gmailRoutes);
app.route('/', fileRoutes);
app.route('/', briefRoutes);
app.route('/', pushRoutes);
app.route('/', calendarRoutes);

app.all('/api/*', (c) => err(c, 'Not found', 404));

app.get('/.well-known/assetlinks.json', (c) => {
  const links = buildAssetLinks(
    c.env.ANDROID_PACKAGE_ID || DEFAULT_ANDROID_PACKAGE_ID,
    c.env.ASSETLINKS_SHA256,
  );
  return c.json(links, 200, {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=300',
  });
});

app.get('/privacy', (c) => {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Cadence — Privacy Policy</title>
  <style>
    body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: #0b0b0d; color: #ece7da; line-height: 1.6; }
    main { max-width: 680px; margin: 0 auto; padding: 48px 24px 64px; }
    h1 { font-family: Georgia, serif; font-size: 32px; margin: 0 0 8px; }
    h2 { font-size: 16px; margin: 28px 0 8px; color: #e8b14e; }
    p, li { color: #c7c1b3; font-size: 15px; }
    a { color: #e8b14e; }
    .meta { color: #9e9a90; font-size: 13px; margin-bottom: 24px; }
  </style>
</head>
<body>
  <main>
    <h1>Cadence — Privacy Policy</h1>
    <p class="meta">Effective date: December 30, 2026 · <a href="https://cadence.sharifi-mohammadreza2002.workers.dev">cadence.sharifi-mohammadreza2002.workers.dev</a></p>
    <p>Cadence is a single-user personal productivity assistant designed for its owner to plan tasks, track study time, and generate daily briefs.</p>
    <h2>Google Data Accessed</h2>
    <p>With explicit user consent via Google OAuth 2.0, Cadence requests only these scopes:</p>
    <ul>
      <li>Basic account identity (<code>openid</code>, <code>email</code>, <code>profile</code>) to label connected accounts.</li>
      <li>Google Tasks (<code>tasks</code>), Google Calendar events (<code>calendar.events</code>), Google Sheets (<code>spreadsheets</code>), Google Docs (<code>documents.readonly</code>), and Google Drive per-file access (<code>drive.file</code>) solely to read schedules and write tasks, study blocks, and mapped rows requested by the owner.</li>
    </ul>
    <p>Cadence does <strong>not</strong> request any Gmail OAuth scopes.</p>
    <h2>Storage &amp; Security</h2>
    <ul>
      <li>OAuth access and refresh tokens are encrypted at rest with AES-GCM-256 in the owner&apos;s private Cloudflare D1 database.</li>
      <li>No personal data or Google user data is sold, rented, or shared with third-party advertisers or data brokers.</li>
    </ul>
    <h2>Revoking Access &amp; Deletion</h2>
    <p>You can remove a connected account at any time inside Cadence under <strong>Settings → Connections</strong>, or revoke access directly at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</p>
    <h2>Contact</h2>
    <p>Contact: instance owner (private single-user deployment).</p>
  </main>
</body>
</html>`;
  return c.html(html, 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=3600',
  });
});

app.get('*', (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
    const res = await runScheduledCron(env, new Date(controller.scheduledTime));
    console.log('[cadence] cron completed:', JSON.stringify(res));
  },
};
