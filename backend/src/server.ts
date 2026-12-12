import { createApp } from './createApp.js';
import { loadConfig } from './config.js';

function main(): void {
  const config = loadConfig();
  const app = createApp(config);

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

main();
