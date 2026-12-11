import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { assertSafeRelativePath } from '../security/urlValidator';
import type { ProjectSummary, SearchMatch, WorkspaceDriver, WorkspaceFileEntry } from '../types';

const WORKSPACE_ROOT_NAME = 'antigravity_workspaces';
const MAX_LOCAL_FILE_BYTES = 1024 * 1024; // 1 MB

// Ephemeral in-memory store used only when previewing in a Web browser
const webProjects: ProjectSummary[] = [];
const webFiles = new Map<string, Map<string, string>>();

function getWorkspacesRoot(): Directory {
  const root = new Directory(Paths.document, WORKSPACE_ROOT_NAME);
  if (!root.exists) {
    root.create({ intermediates: true, idempotent: true });
  }
  return root;
}

function getMetadataFile(): File {
  const root = getWorkspacesRoot();
  return new File(root, '_projects.json');
}

function sanitizeProjectId(id: string): string {
  const clean = id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean) throw new Error('Invalid local project id');
  return clean;
}

export async function listLocalProjects(): Promise<ProjectSummary[]> {
  if (Platform.OS === 'web') {
    return [...webProjects];
  }
  const meta = getMetadataFile();
  if (!meta.exists) return [];
  try {
    const raw = await meta.text();
    const parsed = JSON.parse(raw) as ProjectSummary[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function saveLocalProjects(projects: ProjectSummary[]): Promise<void> {
  if (Platform.OS === 'web') {
    webProjects.splice(0, webProjects.length, ...projects);
    return;
  }
  const meta = getMetadataFile();
  if (!meta.exists) {
    meta.create({ intermediates: true, overwrite: true });
  }
  await meta.write(JSON.stringify(projects, null, 2));
}

export async function createLocalProject(
  name: string,
  template: 'node-ts' | 'python' | 'blank'
): Promise<ProjectSummary> {
  const projects = await listLocalProjects();
  const id = `loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();
  const project: ProjectSummary = {
    id,
    name: name.trim() || 'Untitled Project',
    template,
    mode: 'local',
    updatedAt: now,
  };

  if (Platform.OS === 'web') {
    webFiles.set(id, new Map());
  } else {
    const dir = new Directory(getWorkspacesRoot(), id);
    dir.create({ intermediates: true, idempotent: true });
  }

  const driver = new LocalWorkspaceDriver(id);
  if (template === 'node-ts') {
    await driver.writeFile(
      'package.json',
      JSON.stringify(
        {
          name: project.name.toLowerCase().replace(/[^a-z0-9-]/g, '-') || 'mobile-app',
          version: '1.0.0',
          type: 'module',
        },
        null,
        2
      ) + '\n'
    );
    await driver.writeFile(
      'index.js',
      `export function hello(name = 'Antigravity') {\n  return \`Hello from \${name} on Mobile!\`;\n}\n`
    );
  } else if (template === 'python') {
    await driver.writeFile(
      'main.py',
      `def hello(name: str = "Antigravity") -> str:\n    return f"Hello from {name} on Mobile!"\n`
    );
  } else {
    await driver.writeFile('README.md', `# ${project.name}\n\nBuilt on Antigravity Mobile.\n`);
  }

  projects.unshift(project);
  await saveLocalProjects(projects);
  return project;
}

export async function deleteLocalProject(projectId: string): Promise<void> {
  const safeId = sanitizeProjectId(projectId);
  if (Platform.OS === 'web') {
    webFiles.delete(safeId);
  } else {
    const dir = new Directory(getWorkspacesRoot(), safeId);
    if (dir.exists) {
      dir.delete();
    }
  }
  const projects = await listLocalProjects();
  await saveLocalProjects(projects.filter((p) => p.id !== safeId));
}

export class LocalWorkspaceDriver implements WorkspaceDriver {
  readonly mode = 'local' as const;
  private readonly projectId: string;
  private readonly projectDir: Directory | null;

  constructor(projectId: string) {
    const safeId = sanitizeProjectId(projectId);
    this.projectId = safeId;
    if (Platform.OS === 'web') {
      if (!webFiles.has(safeId)) {
        webFiles.set(safeId, new Map());
      }
      this.projectDir = null;
      return;
    }
    this.projectDir = new Directory(getWorkspacesRoot(), safeId);
    if (!this.projectDir.exists) {
      this.projectDir.create({ intermediates: true, idempotent: true });
    }
  }

  private resolveSegments(relPath: string): string[] {
    const safe = assertSafeRelativePath(relPath);
    return safe.split('/').filter(Boolean);
  }

  async listFiles(): Promise<WorkspaceFileEntry[]> {
    if (Platform.OS === 'web' || !this.projectDir) {
      const map = webFiles.get(this.projectId) ?? new Map<string, string>();
      return [...map.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([path, content]) => ({
          path,
          type: 'file' as const,
          sizeBytes: content.length,
        }));
    }

    const entries: WorkspaceFileEntry[] = [];
    const rootDir = this.projectDir;

    const walk = (dir: Directory, prefix: string): void => {
      if (!dir.exists) return;
      const items = dir.list();
      items.sort((a, b) => a.name.localeCompare(b.name));
      for (const item of items) {
        const rel = prefix ? `${prefix}/${item.name}` : item.name;
        if (item instanceof Directory) {
          entries.push({ path: rel, type: 'directory' });
          walk(item, rel);
        } else {
          entries.push({ path: rel, type: 'file', sizeBytes: item.size ?? 0 });
        }
      }
    };

    walk(rootDir, '');
    return entries;
  }

  async readFile(relPath: string): Promise<{ path: string; content: string; sizeBytes: number }> {
    const segments = this.resolveSegments(relPath);
    const joined = segments.join('/');
    if (Platform.OS === 'web' || !this.projectDir) {
      const content = webFiles.get(this.projectId)?.get(joined);
      if (content === undefined) {
        throw new Error(`File not found: ${relPath}`);
      }
      return { path: joined, content, sizeBytes: content.length };
    }
    const file = new File(this.projectDir, ...segments);
    if (!file.exists) {
      throw new Error(`File not found: ${relPath}`);
    }
    const size = file.size ?? 0;
    if (size > MAX_LOCAL_FILE_BYTES) {
      throw new Error(`File exceeds ${MAX_LOCAL_FILE_BYTES} byte limit`);
    }
    const content = await file.text();
    return { path: joined, content, sizeBytes: size };
  }

  async writeFile(relPath: string, content: string): Promise<{ path: string; sizeBytes: number }> {
    if (content.length > MAX_LOCAL_FILE_BYTES) {
      throw new Error(`Content exceeds ${MAX_LOCAL_FILE_BYTES} byte limit`);
    }
    const segments = this.resolveSegments(relPath);
    const joined = segments.join('/');
    if (Platform.OS === 'web' || !this.projectDir) {
      const map = webFiles.get(this.projectId) ?? new Map<string, string>();
      map.set(joined, content);
      webFiles.set(this.projectId, map);
      return { path: joined, sizeBytes: content.length };
    }
    if (segments.length > 1) {
      const parentDir = new Directory(this.projectDir, ...segments.slice(0, -1));
      if (!parentDir.exists) {
        parentDir.create({ intermediates: true, idempotent: true });
      }
    }
    const file = new File(this.projectDir, ...segments);
    if (!file.exists) {
      file.create({ intermediates: true, overwrite: true });
    }
    await file.write(content);
    return { path: joined, sizeBytes: file.size ?? content.length };
  }

  async patchFile(
    relPath: string,
    target: string,
    replacement: string,
    replaceAll = false
  ): Promise<{ path: string; replacements: number }> {
    if (!target) {
      throw new Error('Target snippet must not be empty');
    }
    const current = await this.readFile(relPath);
    const parts = current.content.split(target);
    const count = parts.length - 1;
    if (count === 0) {
      throw new Error(`Target text not found in ${relPath}`);
    }
    if (!replaceAll && count > 1) {
      throw new Error(
        `Target text matched ${count} times in ${relPath}; include more surrounding context`
      );
    }
    const updated = replaceAll
      ? parts.join(replacement)
      : current.content.replace(target, () => replacement);
    await this.writeFile(current.path, updated);
    return { path: current.path, replacements: replaceAll ? count : 1 };
  }

  async deleteFile(relPath: string): Promise<{ path: string }> {
    const segments = this.resolveSegments(relPath);
    const joined = segments.join('/');
    if (Platform.OS === 'web' || !this.projectDir) {
      const map = webFiles.get(this.projectId);
      if (map?.delete(joined)) {
        return { path: joined };
      }
      throw new Error(`Path not found: ${relPath}`);
    }
    const file = new File(this.projectDir, ...segments);
    if (file.exists) {
      file.delete();
      return { path: joined };
    }
    const dir = new Directory(this.projectDir, ...segments);
    if (dir.exists) {
      dir.delete();
      return { path: joined };
    }
    throw new Error(`Path not found: ${relPath}`);
  }

  async searchFiles(query: string): Promise<SearchMatch[]> {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const files = await this.listFiles();
    const matches: SearchMatch[] = [];

    for (const entry of files) {
      if (entry.type !== 'file') continue;
      if ((entry.sizeBytes ?? 0) > 256 * 1024) continue;
      const { content } = await this.readFile(entry.path);
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? '';
        if (line.toLowerCase().includes(needle)) {
          matches.push({ path: entry.path, line: i + 1, preview: line.trim().slice(0, 180) });
          if (matches.length >= 100) return matches;
        }
      }
    }
    return matches;
  }
}
