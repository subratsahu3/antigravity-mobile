import cors from 'cors';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import rateLimitImport from 'express-rate-limit';
import helmetImport from 'helmet';
import { ZodError } from 'zod';
import type { AppConfig } from './config.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createProjectRouter } from './routes/projectRoutes.js';
import { redactSecrets } from './security/crypto.js';
import { SandboxRunner } from './services/sandboxRunner.js';
import { UserProjectStore } from './services/userStore.js';
import { WorkspaceService } from './services/workspaceService.js';

interface HttpError extends Error {
  statusCode?: number;
}

type MiddlewareFactory = (options?: Record<string, unknown>) => RequestHandler;

function resolveMiddlewareFactory(mod: unknown, name: string): MiddlewareFactory {
  if (typeof mod === 'function') {
    return mod as MiddlewareFactory;
  }
  if (mod && typeof mod === 'object' && 'default' in mod) {
    const inner = (mod as { default?: unknown }).default;
    if (typeof inner === 'function') {
      return inner as MiddlewareFactory;
    }
  }
  throw new TypeError(`Expected ${name} middleware factory function`);
}

const helmet = resolveMiddlewareFactory(helmetImport, 'helmet');
const rateLimit = resolveMiddlewareFactory(rateLimitImport, 'express-rate-limit');

export function createApp(config: AppConfig, app: express.Express = express()): express.Express {
  const store = new UserProjectStore(config.dataDir, config.useVercelBlob);
  const workspace = new WorkspaceService(
    config.dataDir,
    config.sandboxMaxFileBytes,
    config.useVercelBlob
  );
  const sandbox = new SandboxRunner(
    config.sandboxDriver,
    config.sandboxDockerImage,
    config.sandboxTimeoutMs,
    config.sandboxMaxOutputBytes
  );

  app.disable('x-powered-by');
  if (config.isVercel) {
    app.set('trust proxy', 1);
  }
  app.use(helmet());

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (config.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        if (
          config.nodeEnv !== 'production' &&
          /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
        ) {
          callback(null, true);
          return;
        }
        callback(new Error('CORS origin denied'));
      },
      methods: ['GET', 'POST', 'PUT', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      maxAge: 600,
    })
  );

  app.use(express.json({ limit: '1mb' }));

  const authLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts, please wait a minute.' },
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded.' },
  });

  app.get('/', (_req, res) => {
    res.json({
      ok: true,
      service: 'antigravity-mobile-sandbox',
      driver: config.sandboxDriver,
      storage: config.useVercelBlob ? 'vercel-blob' : 'local',
    });
  });

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'antigravity-mobile-sandbox',
      driver: config.sandboxDriver,
      storage: config.useVercelBlob ? 'vercel-blob' : 'local',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authLimiter, createAuthRouter(store, workspace, config));
  app.use('/api/projects', apiLimiter, createProjectRouter(store, workspace, sandbox, config.jwtSecret));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      const firstMessage = err.issues[0]?.message || 'Validation failed';
      res.status(400).json({
        error: firstMessage,
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
      return;
    }

    const httpErr = err as HttpError;
    const status = typeof httpErr?.statusCode === 'number' ? httpErr.statusCode : 500;
    const safeMessage =
      status >= 500 && config.nodeEnv === 'production'
        ? 'Internal server error'
        : redactSecrets(httpErr?.message || 'Unexpected error');

    res.status(status).json({ error: safeMessage });
  });

  return app;
}
