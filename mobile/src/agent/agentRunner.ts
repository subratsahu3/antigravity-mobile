import { assertSafeRelativePath } from '../security/urlValidator';
import { redactSecrets } from '../security/redaction';
import type { AgentStepLog, PendingApproval, WorkspaceDriver } from '../types';
import {
  callGeminiGenerateContent,
  type GeminiContent,
  type GeminiFunctionDeclaration,
} from './geminiClient';

const MAX_AGENT_TURNS = 10;

export function getAgentTools(includeExec: boolean, includeGitClone = false): GeminiFunctionDeclaration[] {
  const base: GeminiFunctionDeclaration[] = [
    {
      name: 'list_files',
      description: 'List files and directories in the active project workspace.',
      parameters: { type: 'OBJECT', properties: {} },
    },
    {
      name: 'read_file',
      description: 'Read the UTF-8 contents of a file inside the active project workspace.',
      parameters: {
        type: 'OBJECT',
        properties: {
          path: { type: 'STRING', description: 'Relative path inside workspace (e.g. src/index.js)' },
        },
        required: ['path'],
      },
    },
    {
      name: 'write_file',
      description: 'Create or overwrite a file inside the active project workspace.',
      parameters: {
        type: 'OBJECT',
        properties: {
          path: { type: 'STRING', description: 'Relative path inside workspace' },
          content: { type: 'STRING', description: 'Complete UTF-8 content to write' },
        },
        required: ['path', 'content'],
      },
    },
    {
      name: 'patch_file',
      description: 'Replace an exact target snippet inside an existing workspace file.',
      parameters: {
        type: 'OBJECT',
        properties: {
          path: { type: 'STRING', description: 'Relative file path' },
          target: { type: 'STRING', description: 'Exact existing text to replace' },
          replacement: { type: 'STRING', description: 'New replacement text' },
          replaceAll: { type: 'BOOLEAN', description: 'Replace all occurrences if true' },
        },
        required: ['path', 'target', 'replacement'],
      },
    },
    {
      name: 'delete_file',
      description: 'Delete a file or directory inside the workspace (requires user approval).',
      parameters: {
        type: 'OBJECT',
        properties: {
          path: { type: 'STRING', description: 'Relative path to delete' },
        },
        required: ['path'],
      },
    },
    {
      name: 'search_files',
      description: 'Search for a text query across files in the workspace.',
      parameters: {
        type: 'OBJECT',
        properties: {
          query: { type: 'STRING', description: 'Case-insensitive text to search for' },
        },
        required: ['query'],
      },
    },
  ];

  if (includeExec) {
    base.push({
      name: 'run_command',
      description:
        'Execute an allowlisted command inside the isolated cloud sandbox (requires explicit user approval).',
      parameters: {
        type: 'OBJECT',
        properties: {
          command: {
            type: 'STRING',
            description: 'Command to run (e.g. "node index.js", "npm test", "python main.py")',
          },
        },
        required: ['command'],
      },
    });
  }

  if (includeGitClone) {
    base.push({
      name: 'git_clone',
      description: 'Clone a public HTTPS git repository into the cloud sandbox (requires user approval).',
      parameters: {
        type: 'OBJECT',
        properties: {
          url: { type: 'STRING', description: 'Public https:// repository URL' },
          targetDir: { type: 'STRING', description: 'Optional target directory name' },
        },
        required: ['url'],
      },
    });
  }

  return base;
}

function classifyToolRisk(
  toolName: string,
  args: Record<string, unknown>,
  requireWriteApproval: boolean
): string | null {
  if (toolName === 'run_command') {
    return `Execute sandbox command: ${String(args.command ?? '')}`;
  }
  if (toolName === 'git_clone') {
    return `Clone HTTPS repository: ${String(args.url ?? '')}`;
  }
  if (toolName === 'delete_file') {
    return `Delete workspace path: ${String(args.path ?? '')}`;
  }
  if ((toolName === 'write_file' || toolName === 'patch_file') && requireWriteApproval) {
    return `${toolName === 'write_file' ? 'Write' : 'Patch'} file: ${String(args.path ?? '')}`;
  }
  const relPath = typeof args.path === 'string' ? args.path.toLowerCase() : '';
  if (
    (toolName === 'write_file' || toolName === 'patch_file') &&
    (relPath.endsWith('.env') || relPath.includes('.env.') || relPath.includes('secret'))
  ) {
    return `Modify sensitive config file: ${String(args.path ?? '')}`;
  }
  return null;
}

function summarizeArgs(args: Record<string, unknown>): string {
  const clone: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (typeof v === 'string' && v.length > 120) {
      clone[k] = `${v.slice(0, 117)}... (${v.length} chars)`;
    } else {
      clone[k] = v;
    }
  }
  return JSON.stringify(clone);
}

export interface AgentRunCallbacks {
  onStep: (step: AgentStepLog) => void;
  requestApproval: (approval: PendingApproval) => Promise<boolean>;
}

/**
 * Runs a bounded multi-turn tool-calling agent loop against Gemini API and the active workspace driver.
 */
export async function runAntigravityAgent(params: {
  apiKey: string;
  model: string;
  projectName: string;
  driver: WorkspaceDriver;
  history: GeminiContent[];
  userPrompt: string;
  requireWriteApproval: boolean;
  callbacks: AgentRunCallbacks;
  signal?: AbortSignal;
}): Promise<{ replyText: string; updatedHistory: GeminiContent[]; modifiedFiles: string[] }> {
  const canExec = typeof params.driver.runCommand === 'function';
  const canGitClone = typeof params.driver.gitClone === 'function';
  const modifiedSet = new Set<string>();
  const systemPrompt = [
    'You are Antigravity Mobile, a secure autonomous software engineering agent running inside a mobile IDE.',
    `Active project: "${params.projectName}" (workspace mode: ${params.driver.mode}).`,
    'Inspect files with list_files/read_file/search_files before editing.',
    'Use patch_file for surgical edits and write_file for new files.',
    canExec
      ? 'You can run tests and scripts via run_command inside the isolated cloud sandbox.'
      : 'Local on-device workspace mode: terminal execution is unavailable; explain how to run on Cloud Sandbox if needed.',
    'Never ask the user to paste secrets into source files. Keep responses concise and accurate.',
  ].join('\n');

  const contents: GeminiContent[] = [
    ...params.history,
    { role: 'user', parts: [{ text: params.userPrompt }] },
  ];

  const tools = getAgentTools(canExec, canGitClone);

  for (let turn = 0; turn < MAX_AGENT_TURNS; turn++) {
    const modelContent = await callGeminiGenerateContent({
      apiKey: params.apiKey,
      model: params.model,
      systemPrompt,
      contents,
      functionDeclarations: tools,
      signal: params.signal,
    });

    contents.push(modelContent);

    const functionCalls = modelContent.parts.filter((p) => p.functionCall);
    if (functionCalls.length === 0) {
      const textParts = modelContent.parts
        .filter((p) => typeof p.text === 'string' && !p.thought)
        .map((p) => p.text!)
        .join('\n')
        .trim();
      return {
        replyText: textParts || 'Done.',
        updatedHistory: contents,
        modifiedFiles: [...modifiedSet],
      };
    }

    const responseParts: GeminiContent['parts'] = [];

    for (const part of functionCalls) {
      const fc = part.functionCall!;
      const toolName = fc.name;
      const args = (fc.args ?? {}) as Record<string, unknown>;

      params.callbacks.onStep({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind: 'tool_call',
        toolName,
        summary: summarizeArgs(args),
        timestamp: new Date().toISOString(),
      });

      const riskReason = classifyToolRisk(toolName, args, params.requireWriteApproval);
      let approved = true;
      if (riskReason) {
        approved = await params.callbacks.requestApproval({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          toolName,
          args,
          riskReason,
        });
      }

      if (!approved) {
        params.callbacks.onStep({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          kind: 'approval_denied',
          toolName,
          summary: 'Denied by user',
          timestamp: new Date().toISOString(),
        });
        responseParts.push({
          functionResponse: {
            name: toolName,
            response: { error: 'Action rejected by user in security approval prompt.' },
          },
        });
        continue;
      }

      let toolOutput: Record<string, unknown>;
      try {
        toolOutput = await executeTool(params.driver, toolName, args);
        if (
          (toolName === 'write_file' || toolName === 'patch_file') &&
          typeof toolOutput.path === 'string'
        ) {
          modifiedSet.add(toolOutput.path);
        }
      } catch (err) {
        toolOutput = {
          error: redactSecrets(err instanceof Error ? err.message : 'Tool execution failed'),
        };
      }

      params.callbacks.onStep({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind: 'tool_result',
        toolName,
        summary: redactSecrets(JSON.stringify(toolOutput)).slice(0, 220),
        timestamp: new Date().toISOString(),
      });

      responseParts.push({
        functionResponse: {
          name: toolName,
          response: toolOutput,
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  return {
    replyText: `Reached maximum agent step limit (${MAX_AGENT_TURNS}). Review the workspace changes and continue if needed.`,
    updatedHistory: contents,
    modifiedFiles: [...modifiedSet],
  };
}

async function executeTool(
  driver: WorkspaceDriver,
  toolName: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  switch (toolName) {
    case 'list_files': {
      const files = await driver.listFiles();
      return { files };
    }
    case 'read_file': {
      const relPath = assertSafeRelativePath(String(args.path ?? ''));
      return await driver.readFile(relPath);
    }
    case 'write_file': {
      const relPath = assertSafeRelativePath(String(args.path ?? ''));
      const content = String(args.content ?? '');
      return await driver.writeFile(relPath, content);
    }
    case 'patch_file': {
      const relPath = assertSafeRelativePath(String(args.path ?? ''));
      const target = String(args.target ?? '');
      const replacement = String(args.replacement ?? '');
      const replaceAll = Boolean(args.replaceAll);
      return await driver.patchFile(relPath, target, replacement, replaceAll);
    }
    case 'delete_file': {
      const relPath = assertSafeRelativePath(String(args.path ?? ''));
      return await driver.deleteFile(relPath);
    }
    case 'search_files': {
      const query = String(args.query ?? '');
      const matches = await driver.searchFiles(query);
      return { matches };
    }
    case 'run_command': {
      if (!driver.runCommand) {
        throw new Error('run_command is only supported in Cloud Sandbox mode.');
      }
      const command = String(args.command ?? '');
      return (await driver.runCommand(command, true)) as unknown as Record<string, unknown>;
    }
    case 'git_clone': {
      if (!driver.gitClone) {
        throw new Error('git_clone is only supported in Cloud Sandbox mode.');
      }
      const url = String(args.url ?? '');
      const targetDir = args.targetDir ? String(args.targetDir) : undefined;
      return (await driver.gitClone(url, targetDir, true)) as unknown as Record<string, unknown>;
    }
    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }
}
