import fs from 'node:fs/promises';
import path from 'node:path';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export class PathSecurityError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'PathSecurityError';
  }
}

/**
 * Validates that an identifier (userId, projectId) contains only safe filename characters.
 */
export function assertSafeId(id: string, label = 'identifier'): string {
  if (!SAFE_ID_REGEX.test(id)) {
    throw new PathSecurityError(`Invalid ${label}: must match [a-zA-Z0-9_-]{1,64}`);
  }
  return id;
}

/**
 * Resolves a relative workspace path strictly inside `projectRoot`.
 * Prevents directory traversal, null bytes, Windows drive escapes, and symlink escapes.
 */
export async function resolveInJail(projectRoot: string, relPath: string): Promise<string> {
  if (relPath.includes('\0')) {
    throw new PathSecurityError('Null byte in path is forbidden');
  }
  const normalizedInput = relPath.replaceAll('\\', '/').trim();
  if (
    normalizedInput.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalizedInput)
  ) {
    throw new PathSecurityError('Absolute paths are forbidden');
  }

  const rootReal = await fs.realpath(projectRoot);
  const candidate = path.resolve(rootReal, normalizedInput || '.');

  if (candidate !== rootReal && !candidate.startsWith(rootReal + path.sep)) {
    throw new PathSecurityError('Path escapes project workspace jail');
  }

  // Walk upward to the deepest existing ancestor and verify realpath does not escape via symlink
  let probe = candidate;
  while (true) {
    try {
      const probeReal = await fs.realpath(probe);
      if (probeReal !== rootReal && !probeReal.startsWith(rootReal + path.sep)) {
        throw new PathSecurityError('Symlink escapes project workspace jail');
      }
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
      const parent = path.dirname(probe);
      if (parent === probe) {
        throw new PathSecurityError('Invalid workspace path');
      }
      probe = parent;
    }
  }

  return candidate;
}

/**
 * Converts an absolute jailed path back to a forward-slash relative path for API responses.
 */
export function toRelativePosix(projectRootReal: string, fullPath: string): string {
  const rel = path.relative(projectRootReal, fullPath);
  return rel.split(path.sep).join('/');
}
