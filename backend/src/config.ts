import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  JWT_SECRET: z.string().optional(),
  JWT_TTL_SECONDS: z.coerce.number().int().min(300).max(604800).default(86400),
  SANDBOX_DRIVER: z.enum(['process', 'docker', 'vercel']).optional(),
  SANDBOX_DOCKER_IMAGE: z.string().min(1).default('node:22-alpine'),
  SANDBOX_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
  SANDBOX_MAX_OUTPUT_BYTES: z.coerce.number().int().min(4096).max(2097152).default(262144),
  SANDBOX_MAX_FILE_BYTES: z.coerce.number().int().min(1024).max(10485760).default(1048576),
  DATA_DIR: z.string().min(1).default('./data'),
  CORS_ORIGINS: z.string().default(''),
  VERCEL: z.string().optional(),
  BLOB_READ_WRITE_TOKEN: z.string().optional(),
  BLOB_STORE_ID: z.string().optional(),
});

export interface AppConfig {
  port: number;
  nodeEnv: 'development' | 'test' | 'production';
  jwtSecret: string;
  jwtTtlSeconds: number;
  sandboxDriver: 'process' | 'docker' | 'vercel';
  sandboxDockerImage: string;
  sandboxTimeoutMs: number;
  sandboxMaxOutputBytes: number;
  sandboxMaxFileBytes: number;
  dataDir: string;
  corsOrigins: string[];
  useVercelBlob: boolean;
  isVercel: boolean;
}

const PLACEHOLDER_SECRET = 'change-this-to-a-64-char-random-secret-before-production';

/**
 * Loads and validates backend configuration from environment variables.
 * Fails fast in production if JWT_SECRET is missing or weak.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.parse(env);

  let jwtSecret = parsed.JWT_SECRET?.trim() ?? '';
  if (parsed.NODE_ENV === 'production') {
    if (jwtSecret.length < 32 || jwtSecret === PLACEHOLDER_SECRET) {
      throw new Error(
        'FATAL: JWT_SECRET must be set to a unique random secret of at least 32 characters in production.'
      );
    }
  } else if (!jwtSecret) {
    // Ephemeral CSPRNG secret for local development/testing only
    jwtSecret = randomBytes(32).toString('hex');
  }

  const corsOrigins = parsed.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const isVercel = parsed.VERCEL === '1';
  const useVercelBlob = Boolean(
    parsed.BLOB_READ_WRITE_TOKEN?.trim() || parsed.BLOB_STORE_ID?.trim()
  );
  const sandboxDriver = parsed.SANDBOX_DRIVER ?? (isVercel ? 'vercel' : 'process');

  return {
    port: parsed.PORT,
    nodeEnv: parsed.NODE_ENV,
    jwtSecret,
    jwtTtlSeconds: parsed.JWT_TTL_SECONDS,
    sandboxDriver,
    sandboxDockerImage: parsed.SANDBOX_DOCKER_IMAGE,
    sandboxTimeoutMs: parsed.SANDBOX_TIMEOUT_MS,
    sandboxMaxOutputBytes: parsed.SANDBOX_MAX_OUTPUT_BYTES,
    sandboxMaxFileBytes: parsed.SANDBOX_MAX_FILE_BYTES,
    dataDir: path.resolve(parsed.DATA_DIR),
    corsOrigins,
    useVercelBlob,
    isVercel,
  };
}
