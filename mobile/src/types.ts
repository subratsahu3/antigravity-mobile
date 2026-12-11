export type WorkspaceMode = 'local' | 'cloud';

export interface ProjectSummary {
  id: string;
  name: string;
  template: 'node-ts' | 'python' | 'blank';
  mode: WorkspaceMode;
  updatedAt: string;
}

export interface WorkspaceFileEntry {
  path: string;
  type: 'file' | 'directory';
  sizeBytes?: number;
}

export interface SearchMatch {
  path: string;
  line: number;
  preview: string;
}

export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
  driver: 'process' | 'docker';
}

export interface WorkspaceDriver {
  readonly mode: WorkspaceMode;
  listFiles(): Promise<WorkspaceFileEntry[]>;
  readFile(relPath: string): Promise<{ path: string; content: string; sizeBytes: number }>;
  writeFile(relPath: string, content: string): Promise<{ path: string; sizeBytes: number }>;
  patchFile(
    relPath: string,
    target: string,
    replacement: string,
    replaceAll?: boolean
  ): Promise<{ path: string; replacements: number }>;
  deleteFile(relPath: string): Promise<{ path: string }>;
  searchFiles(query: string): Promise<SearchMatch[]>;
  runCommand?(command: string, approved: boolean): Promise<ExecResult>;
  gitClone?(url: string, targetDir: string | undefined, approved: boolean): Promise<ExecResult>;
}

export interface PendingApproval {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  riskReason: string;
}

export interface AgentStepLog {
  id: string;
  kind: 'tool_call' | 'tool_result' | 'approval_denied';
  toolName: string;
  summary: string;
  timestamp: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  steps?: AgentStepLog[];
  modifiedFiles?: string[];
  timestamp: string;
}
