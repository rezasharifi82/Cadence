const baseUrl = process.env.CADENCE_URL ?? 'http://127.0.0.1:8787';
const pin = process.env.APP_PIN ?? '123456';

async function main() {
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  if (!login.ok) throw new Error(`Login failed (${login.status})`);
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';

  const res = await fetch(`${baseUrl}/api/briefs/generate?type=morning&force=1`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  const json = await res.json();
  console.log(JSON.stringify(json, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
