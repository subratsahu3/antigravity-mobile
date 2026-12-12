import fs from 'node:fs/promises';
import path from 'node:path';
import { assertSafeId, PathSecurityError, resolveInJail, toRelativePosix } from '../security/pathJail.js';
import {
  deletePrivateBlob,
  deletePrivateBlobPrefix,
  listPrivateBlobs,
  readPrivateBlobText,
  writePrivateBlobText,
} from '../storage/blobStorage.js';

export interface FileEntry {
  path: string;
  type: 'file' | 'directory';
  sizeBytes?: number;
}

export interface SearchMatch {
  path: string;
  line: number;
  preview: string;
}

export class WorkspaceValidationError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceValidationError';
  }
}

export class WorkspaceNotFoundError extends Error {
  readonly statusCode = 404;
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceNotFoundError';
  }
}

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.expo', 'dist', '__pycache__']);
const MAX_LIST_ENTRIES = 2000;
const MAX_SEARCH_MATCHES = 100;

function assertSafeVirtualRelPath(relPath: string): string {
  if (relPath.includes('\0')) {
    throw new PathSecurityError('Null byte in path is forbidden');
  }
  const normalized = relPath.replaceAll('\\', '/').trim();
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new PathSecurityError('Invalid or absolute paths are forbidden');
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === '.' || s === '..')) {
    throw new PathSecurityError('Path traversal is forbidden');
  }
  return segments.join('/');
}

export class WorkspaceService {
  constructor(
    private readonly dataDir: string,
    private readonly maxFileBytes: number,
    private readonly useVercelBlob = false
  ) {}

  getProjectRoot(ownerId: string, projectId: string): string {
    const safeOwner = assertSafeId(ownerId, 'ownerId');
    const safeProject = assertSafeId(projectId, 'projectId');
    if (this.useVercelBlob) {
      return `antigravity/workspaces/${safeOwner}/${safeProject}`;
    }
    return path.join(this.dataDir, 'workspaces', safeOwner, safeProject);
  }

  async initProjectWorkspace(
    ownerId: string,
    projectId: string,
    template: 'node-ts' | 'python' | 'blank',
    projectName: string
  ): Promise<string> {
    const root = this.getProjectRoot(ownerId, projectId);
    if (!this.useVercelBlob) {
      await fs.mkdir(root, { recursive: true });
    }

    if (template === 'node-ts') {
      await this.writeFile(
        root,
        'package.json',
        JSON.stringify(
          {
            name: projectName.toLowerCase().replace(/[^a-z0-9-]/g, '-') || 'sandbox-app',
            version: '1.0.0',
            type: 'module',
            scripts: { start: 'node index.js', test: 'node --test' },
          },
          null,
          2
        ) + '\n'
      );
      await this.writeFile(
        root,
        'index.js',
        `export function greet(name = 'Antigravity') {\n  return \`Hello from \${name} Mobile Sandbox!\`;\n}\n\nconsole.log(greet());\n`
      );
    } else if (template === 'python') {
      await this.writeFile(
        root,
        'main.py',
        `def greet(name: str = "Antigravity") -> str:\n    return f"Hello from {name} Mobile Sandbox!"\n\nif __name__ == "__main__":\n    print(greet())\n`
      );
    } else {
      await this.writeFile(root, 'README.md', `# ${projectName}\n\nCreated in Antigravity Mobile.\n`);
    }

    return root;
  }

  async deleteProjectWorkspace(ownerId: string, projectId: string): Promise<void> {
    const root = this.getProjectRoot(ownerId, projectId);
    if (this.useVercelBlob) {
      await deletePrivateBlobPrefix(`${root}/`);
      return;
    }
    await fs.rm(root, { recursive: true, force: true });
  }

  async deleteUserWorkspaces(ownerId: string): Promise<void> {
    const safeOwner = assertSafeId(ownerId, 'ownerId');
    if (this.useVercelBlob) {
      await deletePrivateBlobPrefix(`antigravity/workspaces/${safeOwner}/`);
      return;
    }
    const userRoot = path.join(this.dataDir, 'workspaces', safeOwner);
    await fs.rm(userRoot, { recursive: true, force: true });
  }

  async listFiles(projectRoot: string): Promise<FileEntry[]> {
    if (this.useVercelBlob) {
      const prefix = `${projectRoot}/`;
      const blobs = await listPrivateBlobs(prefix);
      const entries: FileEntry[] = [];
      for (const blob of blobs) {
        if (entries.length >= MAX_LIST_ENTRIES) break;
        const rel = blob.pathname.slice(prefix.length);
        if (!rel) continue;
        const firstSeg = rel.split('/')[0] ?? '';
        if (IGNORED_DIRS.has(firstSeg)) continue;
        entries.push({ path: rel, type: 'file', sizeBytes: blob.size });
      }
      entries.sort((a, b) => a.path.localeCompare(b.path));
      return entries;
    }

    const rootReal = await fs.realpath(projectRoot);
    const entries: FileEntry[] = [];

    const walk = async (dirReal: string): Promise<void> => {
      if (entries.length >= MAX_LIST_ENTRIES) return;
      const dirents = await fs.readdir(dirReal, { withFileTypes: true });
      dirents.sort((a, b) => a.name.localeCompare(b.name));

      for (const dirent of dirents) {
        if (entries.length >= MAX_LIST_ENTRIES) break;
        if (dirent.isSymbolicLink()) continue;
        if (dirent.isDirectory() && IGNORED_DIRS.has(dirent.name)) continue;

        const full = path.join(dirReal, dirent.name);
        const rel = toRelativePosix(rootReal, full);

        if (dirent.isDirectory()) {
          entries.push({ path: rel, type: 'directory' });
          await walk(full);
        } else if (dirent.isFile()) {
          const stat = await fs.stat(full);
          entries.push({ path: rel, type: 'file', sizeBytes: stat.size });
        }
      }
    };

    await walk(rootReal);
    return entries;
  }

  async readFile(
    projectRoot: string,
    relPath: string
  ): Promise<{ path: string; content: string; sizeBytes: number }> {
    if (this.useVercelBlob) {
      const safeRel = assertSafeVirtualRelPath(relPath);
      const content = await readPrivateBlobText(`${projectRoot}/${safeRel}`);
      if (content === null) {
        throw new WorkspaceNotFoundError(`File not found: ${relPath}`);
      }
      const sizeBytes = Buffer.byteLength(content, 'utf8');
      if (sizeBytes > this.maxFileBytes) {
        throw new WorkspaceValidationError(
          `File exceeds maximum allowed size (${this.maxFileBytes} bytes)`
        );
      }
      return { path: safeRel, content, sizeBytes };
    }

    const target = await resolveInJail(projectRoot, relPath);
    let stat;
    try {
      stat = await fs.stat(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new WorkspaceNotFoundError(`File not found: ${relPath}`);
      }
      throw err;
    }
    if (!stat.isFile()) {
      throw new WorkspaceValidationError(`Path is not a file: ${relPath}`);
    }
    if (stat.size > this.maxFileBytes) {
      throw new WorkspaceValidationError(
        `File exceeds maximum allowed size (${this.maxFileBytes} bytes)`
      );
    }
    const content = await fs.readFile(target, 'utf8');
    const rootReal = await fs.realpath(projectRoot);
    return { path: toRelativePosix(rootReal, target), content, sizeBytes: stat.size };
  }

  async writeFile(
    projectRoot: string,
    relPath: string,
    content: string
  ): Promise<{ path: string; sizeBytes: number }> {
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > this.maxFileBytes) {
      throw new WorkspaceValidationError(
        `Content exceeds maximum allowed file size (${this.maxFileBytes} bytes)`
      );
    }

    if (this.useVercelBlob) {
      const safeRel = assertSafeVirtualRelPath(relPath);
      await writePrivateBlobText(`${projectRoot}/${safeRel}`, content);
      return { path: safeRel, sizeBytes: bytes };
    }

    const target = await resolveInJail(projectRoot, relPath);
    const rootReal = await fs.realpath(projectRoot);
    if (target === rootReal) {
      throw new PathSecurityError('Cannot overwrite workspace root directory');
    }

    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, 'utf8');
    return { path: toRelativePosix(rootReal, target), sizeBytes: bytes };
  }

  async patchFile(
    projectRoot: string,
    relPath: string,
    targetText: string,
    replacement: string,
    replaceAll = false
  ): Promise<{ path: string; replacements: number; sizeBytes: number }> {
    if (!targetText) {
      throw new WorkspaceValidationError('Target text must be non-empty');
    }
    const file = await this.readFile(projectRoot, relPath);
    const parts = file.content.split(targetText);
    const occurrences = parts.length - 1;

    if (occurrences === 0) {
      throw new WorkspaceValidationError(`Target text not found in ${relPath}`);
    }
    if (!replaceAll && occurrences > 1) {
      throw new WorkspaceValidationError(
        `Target text matched ${occurrences} times in ${relPath}; provide more context or set replaceAll=true`
      );
    }

    const updated = replaceAll
      ? parts.join(replacement)
      : file.content.replace(targetText, () => replacement);

    const written = await this.writeFile(projectRoot, file.path, updated);
    return { path: written.path, replacements: replaceAll ? occurrences : 1, sizeBytes: written.sizeBytes };
  }

  async deleteFile(projectRoot: string, relPath: string): Promise<{ path: string }> {
    if (this.useVercelBlob) {
      const safeRel = assertSafeVirtualRelPath(relPath);
      const exactKey = `${projectRoot}/${safeRel}`;
      const matches = await listPrivateBlobs(exactKey);
      const exactOrChild = matches.filter(
        (b) => b.pathname === exactKey || b.pathname.startsWith(`${exactKey}/`)
      );
      if (exactOrChild.length === 0) {
        throw new WorkspaceNotFoundError(`Path not found: ${relPath}`);
      }
      for (const blob of exactOrChild) {
        await deletePrivateBlob(blob.url);
      }
      return { path: safeRel };
    }

    const target = await resolveInJail(projectRoot, relPath);
    const rootReal = await fs.realpath(projectRoot);
    if (target === rootReal) {
      throw new PathSecurityError('Cannot delete workspace root directory');
    }
    try {
      await fs.rm(target, { recursive: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new WorkspaceNotFoundError(`Path not found: ${relPath}`);
      }
      throw err;
    }
    return { path: toRelativePosix(rootReal, target) };
  }

  async searchFiles(projectRoot: string, query: string): Promise<SearchMatch[]> {
    const needle = query.trim();
    if (!needle) {
      throw new WorkspaceValidationError('Search query must be non-empty');
    }

    const files = await this.listFiles(projectRoot);
    const matches: SearchMatch[] = [];
    const lowerNeedle = needle.toLowerCase();

    for (const entry of files) {
      if (matches.length >= MAX_SEARCH_MATCHES) break;
      if (entry.type !== 'file') continue;
      if ((entry.sizeBytes ?? 0) > 256 * 1024) continue;

      const { content } = await this.readFile(projectRoot, entry.path);
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? '';
        if (line.toLowerCase().includes(lowerNeedle)) {
          matches.push({
            path: entry.path,
            line: i + 1,
            preview: line.trim().slice(0, 200),
          });
          if (matches.length >= MAX_SEARCH_MATCHES) break;
        }
      }
    }

    return matches;
  }

  async exportProjectFiles(
    projectRoot: string
  ): Promise<Array<{ path: string; content: string }>> {
    const entries = await this.listFiles(projectRoot);
    const out: Array<{ path: string; content: string }> = [];
    let totalBytes = 0;

    for (const entry of entries) {
      if (entry.type !== 'file') continue;
      if (out.length >= 200) break;
      const size = entry.sizeBytes ?? 0;
      if (size > this.maxFileBytes || totalBytes + size > 4 * 1024 * 1024) continue;
      const file = await this.readFile(projectRoot, entry.path);
      out.push({ path: file.path, content: file.content });
      totalBytes += file.sizeBytes;
    }

    return out;
  }
}
