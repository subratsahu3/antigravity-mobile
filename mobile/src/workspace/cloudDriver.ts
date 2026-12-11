import { Platform } from 'react-native';
import { redactSecrets } from '../security/redaction';
import { assertSafeRelativePath, validateSandboxUrl } from '../security/urlValidator';
import type {
  ExecResult,
  ProjectSummary,
  SearchMatch,
  WorkspaceDriver,
  WorkspaceFileEntry,
} from '../types';

export class CloudApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'CloudApiError';
  }
}

async function requestJson<T>(
  baseUrl: string,
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    token?: string;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new CloudApiError(
      redactSecrets(data.error || `Sandbox HTTP ${res.status}`),
      res.status
    );
  }
  return data;
}

export function normalizeValidatedBaseUrl(rawUrl: string, allowInsecureDev: boolean): string {
  const check = validateSandboxUrl(rawUrl, allowInsecureDev);
  if (!check.valid || !check.normalized) {
    throw new Error(check.error || 'Invalid sandbox URL');
  }
  return check.normalized;
}

export function getDefaultLocalSandboxUrl(): string {
  return Platform.OS === 'android' ? 'http://10.0.2.2:8787' : 'http://localhost:8787';
}

export async function checkSandboxHealth(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/health`);
    return res.ok;
  } catch {
    return false;
  }
}

export async function authenticateCloudSandbox(params: {
  baseUrl: string;
  mode: 'login' | 'register';
  authType?: 'email' | 'phone' | 'username';
  identifier: string;
  password: string;
}): Promise<{
  token: string;
  user: {
    id: string;
    username: string;
    authType?: 'email' | 'phone' | 'username';
    email?: string;
    phone?: string;
  };
}> {
  return requestJson(params.baseUrl, `/api/auth/${params.mode}`, {
    method: 'POST',
    body: {
      authType: params.authType,
      identifier: params.identifier.trim(),
      password: params.password,
    },
  });
}

export async function listCloudProjects(baseUrl: string, token: string): Promise<ProjectSummary[]> {
  const res = await requestJson<{
    projects: Array<{
      id: string;
      name: string;
      template: 'node-ts' | 'python' | 'blank';
      updatedAt: string;
    }>;
  }>(baseUrl, '/api/projects', { token });

  return res.projects.map((p) => ({
    id: p.id,
    name: p.name,
    template: p.template,
    mode: 'cloud',
    updatedAt: p.updatedAt,
  }));
}

export async function createCloudProject(
  baseUrl: string,
  token: string,
  name: string,
  template: 'node-ts' | 'python' | 'blank'
): Promise<ProjectSummary> {
  const res = await requestJson<{
    project: {
      id: string;
      name: string;
      template: 'node-ts' | 'python' | 'blank';
      updatedAt: string;
    };
  }>(baseUrl, '/api/projects', {
    method: 'POST',
    token,
    body: { name, template },
  });

  return {
    id: res.project.id,
    name: res.project.name,
    template: res.project.template,
    mode: 'cloud',
    updatedAt: res.project.updatedAt,
  };
}

export async function deleteCloudProject(
  baseUrl: string,
  token: string,
  projectId: string
): Promise<void> {
  await requestJson(baseUrl, `/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'DELETE',
    token,
  });
}

export async function deleteCloudAccount(baseUrl: string, token: string): Promise<void> {
  await requestJson(baseUrl, '/api/auth/account', {
    method: 'DELETE',
    token,
  });
}

export class CloudWorkspaceDriver implements WorkspaceDriver {
  readonly mode = 'cloud' as const;

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly projectId: string
  ) {}

  async listFiles(): Promise<WorkspaceFileEntry[]> {
    const res = await requestJson<{ files: WorkspaceFileEntry[] }>(
      this.baseUrl,
      `/api/projects/${encodeURIComponent(this.projectId)}/files`,
      { token: this.token }
    );
    return res.files;
  }

  async readFile(relPath: string): Promise<{ path: string; content: string; sizeBytes: number }> {
    const safe = assertSafeRelativePath(relPath);
    return requestJson(
      this.baseUrl,
      `/api/projects/${encodeURIComponent(this.projectId)}/file?path=${encodeURIComponent(safe)}`,
      { token: this.token }
    );
  }

  async writeFile(relPath: string, content: string): Promise<{ path: string; sizeBytes: number }> {
    const safe = assertSafeRelativePath(relPath);
    return requestJson(
      this.baseUrl,
      `/api/projects/${encodeURIComponent(this.projectId)}/file`,
      {
        method: 'PUT',
        token: this.token,
        body: { path: safe, content },
      }
    );
  }

  async patchFile(
    relPath: string,
    target: string,
    replacement: string,
    replaceAll = false
  ): Promise<{ path: string; replacements: number }> {
    const safe = assertSafeRelativePath(relPath);
    return requestJson(
      this.baseUrl,
      `/api/projects/${encodeURIComponent(this.projectId)}/patch`,
      {
        method: 'POST',
        token: this.token,
        body: { path: safe, target, replacement, replaceAll },
      }
    );
  }

  async deleteFile(relPath: string): Promise<{ path: string }> {
    const safe = assertSafeRelativePath(relPath);
    return requestJson(
      this.baseUrl,
      `/api/projects/${encodeURIComponent(this.projectId)}/file?path=${encodeURIComponent(safe)}`,
      { method: 'DELETE', token: this.token }
    );
  }

  async searchFiles(query: string): Promise<SearchMatch[]> {
    const res = await requestJson<{ matches: SearchMatch[] }>(
      this.baseUrl,
      `/api/projects/${encodeURIComponent(this.projectId)}/search?q=${encodeURIComponent(query)}`,
      { token: this.token }
    );
    return res.matches;
  }

  async runCommand(command: string, approved: boolean): Promise<ExecResult> {
    return requestJson(
      this.baseUrl,
      `/api/projects/${encodeURIComponent(this.projectId)}/exec`,
      {
        method: 'POST',
        token: this.token,
        body: { command, approved },
      }
    );
  }

  async gitClone(url: string, targetDir: string | undefined, approved: boolean): Promise<ExecResult> {
    return requestJson(
      this.baseUrl,
      `/api/projects/${encodeURIComponent(this.projectId)}/git/clone`,
      {
        method: 'POST',
        token: this.token,
        body: { url, targetDir, approved },
      }
    );
  }
}
