import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Sandbox } from '@vercel/sandbox';
import { redactSecrets } from '../security/crypto.js';
import type { WorkspaceService } from './workspaceService.js';

export class SandboxCommandError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'SandboxCommandError';
  }
}

export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
  driver: 'process' | 'docker' | 'vercel';
}

const SHELL_META_REGEX = /[;&|`$><\r\n]/;

const ALLOWED_PROCESS_BINARIES = new Set([
  'node',
  'npm',
  'npx',
  'python',
  'python3',
  'pytest',
  'tsc',
  'git',
  'ls',
  'cat',
  'echo',
  'pwd',
]);

const BLOCKED_GIT_FLAGS = new Set(['-c', '--upload-pack', '--exec', '--receive-pack']);

/**
 * Splits a command string into argv tokens without invoking a shell.
 */
export function tokenizeCommand(command: string): string[] {
  const trimmed = command.trim();
  if (!trimmed) {
    throw new SandboxCommandError('Command must not be empty');
  }
  if (SHELL_META_REGEX.test(trimmed)) {
    throw new SandboxCommandError(
      'Shell metacharacters (;, &, |, `, $, >, <, newlines) are blocked in sandbox mode'
    );
  }

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }

  if (quote) {
    throw new SandboxCommandError('Unterminated quote in command');
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function validateProcessCommand(tokens: string[]): { bin: string; args: string[] } {
  const [rawBin, ...args] = tokens;
  if (!rawBin) {
    throw new SandboxCommandError('Missing executable name');
  }
  const bin = rawBin.toLowerCase();
  if (!ALLOWED_PROCESS_BINARIES.has(bin)) {
    throw new SandboxCommandError(
      `Executable "${rawBin}" is not in the sandbox allowlist. Allowed: ${[...ALLOWED_PROCESS_BINARIES].join(', ')}`
    );
  }

  for (const arg of args) {
    if (arg.includes('..')) {
      throw new SandboxCommandError('Parent directory traversal ("..") in arguments is blocked');
    }
    if (bin === 'git' && BLOCKED_GIT_FLAGS.has(arg.split('=')[0] ?? '')) {
      throw new SandboxCommandError(`Flag "${arg}" is blocked for git in sandbox mode`);
    }
  }

  if (bin === 'git' && args[0] === 'clone') {
    throw new SandboxCommandError('Use the dedicated /git/clone endpoint for repository cloning');
  }

  return { bin: rawBin, args };
}

function buildSanitizedEnv(): NodeJS.ProcessEnv {
  const safeEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'sandbox',
    CI: 'true',
  };
  if (process.env.PATH) {
    safeEnv.PATH = process.env.PATH;
  }
  if (process.env.SystemRoot) {
    safeEnv.SystemRoot = process.env.SystemRoot;
  }
  return safeEnv;
}

function truncateText(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) {
    return { text: redactSecrets(text), truncated: false };
  }
  return {
    text: redactSecrets(buf.subarray(0, maxBytes).toString('utf8')),
    truncated: true,
  };
}

export class SandboxRunner {
  constructor(
    private readonly driver: 'process' | 'docker' | 'vercel',
    private readonly dockerImage: string,
    private readonly timeoutMs: number,
    private readonly maxOutputBytes: number
  ) {}

  async run(
    projectRoot: string,
    command: string,
    workspaceFiles?: Array<{ path: string; content: string }>
  ): Promise<ExecResult> {
    if (this.driver === 'vercel') {
      return this.runVercelSandbox(command, workspaceFiles ?? []);
    }
    if (this.driver === 'docker') {
      return this.runDocker(projectRoot, command);
    }
    const tokens = tokenizeCommand(command);
    const { bin, args } = validateProcessCommand(tokens);
    const resolved = this.resolveExecutable(bin, args);
    return this.spawnBounded(resolved.bin, resolved.args, projectRoot, 'process');
  }

  async cloneRepository(
    projectRoot: string,
    safeUrl: URL,
    targetDir: string,
    workspace: WorkspaceService
  ): Promise<ExecResult> {
    if (this.driver === 'vercel') {
      return this.cloneInVercelSandbox(projectRoot, safeUrl, targetDir, workspace);
    }
    return this.spawnBounded(
      'git',
      ['clone', '--depth=1', '--', safeUrl.toString(), targetDir],
      projectRoot,
      this.driver === 'docker' ? 'docker' : 'process'
    );
  }

  private async runVercelSandbox(
    command: string,
    workspaceFiles: Array<{ path: string; content: string }>
  ): Promise<ExecResult> {
    const tokens = tokenizeCommand(command);
    const { bin, args } = validateProcessCommand(tokens);

    const sandbox = await Sandbox.create({
      timeout: Math.max(this.timeoutMs * 4, 60000),
      persistent: false,
      networkPolicy: 'deny-all',
    });

    try {
      if (workspaceFiles.length > 0) {
        await sandbox.writeFiles(
          workspaceFiles.map((f) => ({
            path: f.path,
            content: Buffer.from(f.content, 'utf8'),
          }))
        );
      }

      const cmdResult = await sandbox.runCommand(bin, args, {
        timeoutMs: this.timeoutMs,
      });

      const [rawOut, rawErr] = await Promise.all([cmdResult.stdout(), cmdResult.stderr()]);
      const out = truncateText(rawOut, this.maxOutputBytes);
      const err = truncateText(rawErr, this.maxOutputBytes);

      return {
        exitCode: cmdResult.exitCode,
        stdout: out.text,
        stderr: err.text,
        timedOut: false,
        truncated: out.truncated || err.truncated,
        driver: 'vercel',
      };
    } catch (err) {
      throw new SandboxCommandError(
        redactSecrets(err instanceof Error ? err.message : 'Vercel Sandbox execution failed')
      );
    } finally {
      await sandbox.stop().catch(() => undefined);
    }
  }

  private async cloneInVercelSandbox(
    projectRoot: string,
    safeUrl: URL,
    targetDir: string,
    workspace: WorkspaceService
  ): Promise<ExecResult> {
    const sandbox = await Sandbox.create({
      source: {
        type: 'git',
        url: safeUrl.toString(),
        depth: 1,
      },
      timeout: 60000,
      persistent: false,
      networkPolicy: 'deny-all',
    });

    try {
      const lsResult = await sandbox.runCommand('git', ['ls-files'], { timeoutMs: 10000 });
      const fileList = (await lsResult.stdout())
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 80);

      let importedCount = 0;
      for (const rel of fileList) {
        if (rel.includes('..') || rel.startsWith('/')) continue;
        const buf = await sandbox.readFileToBuffer({ path: rel });
        if (!buf || buf.length > 256 * 1024 || buf.includes(0)) continue;
        await workspace.writeFile(projectRoot, `${targetDir}/${rel}`, buf.toString('utf8'));
        importedCount++;
      }

      return {
        exitCode: lsResult.exitCode,
        stdout: `Cloned ${importedCount} text files into ${targetDir}/`,
        stderr: redactSecrets(await lsResult.stderr()),
        timedOut: false,
        truncated: false,
        driver: 'vercel',
      };
    } catch (err) {
      throw new SandboxCommandError(
        redactSecrets(err instanceof Error ? err.message : 'Git clone failed in Vercel Sandbox')
      );
    } finally {
      await sandbox.stop().catch(() => undefined);
    }
  }

  private resolveExecutable(bin: string, args: string[]): { bin: string; args: string[] } {
    if (process.platform === 'win32' && (bin === 'npm' || bin === 'npx')) {
      const cliName = bin === 'npm' ? 'npm-cli.js' : 'npx-cli.js';
      const candidate = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', cliName);
      if (fs.existsSync(candidate)) {
        return { bin: process.execPath, args: [candidate, ...args] };
      }
    }
    return { bin, args };
  }

  private runDocker(projectRoot: string, command: string): Promise<ExecResult> {
    if (!command.trim()) {
      throw new SandboxCommandError('Command must not be empty');
    }
    const dockerArgs = [
      'run',
      '--rm',
      '--network=none',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges:true',
      '--read-only',
      '--tmpfs',
      '/tmp:rw,noexec,nosuid,size=64m',
      '--memory=512m',
      '--cpus=1',
      '--pids-limit=64',
      '-u',
      '1000:1000',
      '-v',
      `${projectRoot}:/workspace:rw`,
      '-w',
      '/workspace',
      this.dockerImage,
      'sh',
      '-c',
      command,
    ];
    return this.spawnBounded('docker', dockerArgs, projectRoot, 'docker');
  }

  private spawnBounded(
    bin: string,
    args: string[],
    cwd: string,
    driver: 'process' | 'docker'
  ): Promise<ExecResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(bin, args, {
        cwd,
        shell: false,
        env: buildSanitizedEnv(),
        windowsHide: true,
      });

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let totalBytes = 0;
      let truncated = false;
      let timedOut = false;

      const appendChunk = (target: Buffer[], chunk: Buffer): void => {
        if (totalBytes >= this.maxOutputBytes) {
          truncated = true;
          return;
        }
        const remaining = this.maxOutputBytes - totalBytes;
        if (chunk.length > remaining) {
          target.push(chunk.subarray(0, remaining));
          totalBytes += remaining;
          truncated = true;
        } else {
          target.push(chunk);
          totalBytes += chunk.length;
        }
      };

      child.stdout.on('data', (chunk: Buffer) => appendChunk(stdoutChunks, chunk));
      child.stderr.on('data', (chunk: Buffer) => appendChunk(stderrChunks, chunk));

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, this.timeoutMs);

      child.on('error', (err) => {
        clearTimeout(timer);
        reject(new SandboxCommandError(`Failed to start command: ${err.message}`));
      });

      child.on('close', (exitCode) => {
        clearTimeout(timer);
        resolve({
          exitCode,
          stdout: redactSecrets(Buffer.concat(stdoutChunks).toString('utf8')),
          stderr: redactSecrets(Buffer.concat(stderrChunks).toString('utf8')),
          timedOut,
          truncated,
          driver,
        });
      });
    });
  }
}
