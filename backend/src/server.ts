import { createApp } from './app.js';
import { loadConfig } from './config.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const app = await createApp(config);

  const server = app.listen(config.port, () => {
    console.log(
      `[antigravity-sandbox] listening on http://0.0.0.0:${config.port} (env=${config.nodeEnv}, driver=${config.sandboxDriver})`
    );
  });

  const shutdown = (): void => {
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[antigravity-sandbox] startup failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
