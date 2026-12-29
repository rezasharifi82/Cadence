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
