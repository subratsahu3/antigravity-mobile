import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../security/crypto.js';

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
  driver: 'process' | 'docker';
}

const SHELL_META_REGEX = /[;&|`$><\r\n]/;

// Allowlisted binaries in local process sandbox mode (no shells, no privilege tools)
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

// Blocked git subcommands/flags that can execute arbitrary shell commands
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
      'Shell metacharacters (;, &, |, `, $, >, <, newlines) are blocked in process sandbox mode'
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

export class SandboxRunner {
  constructor(
    private readonly driver: 'process' | 'docker',
    private readonly dockerImage: string,
    private readonly timeoutMs: number,
    private readonly maxOutputBytes: number
  ) {}

  async run(projectRoot: string, command: string): Promise<ExecResult> {
    if (this.driver === 'docker') {
      return this.runDocker(projectRoot, command);
    }
    const tokens = tokenizeCommand(command);
    const { bin, args } = validateProcessCommand(tokens);
    const resolved = this.resolveExecutable(bin, args);
    return this.spawnBounded(resolved.bin, resolved.args, projectRoot, 'process');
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

  async runGitArgs(projectRoot: string, args: string[]): Promise<ExecResult> {
    return this.spawnBounded('git', args, projectRoot, 'process');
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
