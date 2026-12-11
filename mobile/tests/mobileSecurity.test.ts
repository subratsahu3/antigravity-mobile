import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runAntigravityAgent } from '../src/agent/agentRunner';
import { maskKeyPreview, redactSecrets } from '../src/security/redaction';
import { assertSafeRelativePath, validateSandboxUrl } from '../src/security/urlValidator';
import type { WorkspaceDriver } from '../src/types';

describe('Mobile security validators', () => {
  it('enforces HTTPS by default and restricts HTTP to local dev hosts', () => {
    assert.equal(validateSandboxUrl('https://sandbox.example.com/', false).valid, true);
    assert.equal(validateSandboxUrl('http://sandbox.example.com', false).valid, false);
    assert.equal(validateSandboxUrl('http://sandbox.example.com', true).valid, false);
    assert.equal(validateSandboxUrl('http://10.0.2.2:8787', true).valid, true);
    assert.equal(validateSandboxUrl('http://192.168.1.50:8787', true).valid, true);
    assert.equal(validateSandboxUrl('https://user:pass@sandbox.example.com', false).valid, false);
  });

  it('rejects traversal and absolute paths on client side', () => {
    assert.throws(() => assertSafeRelativePath('../secret.txt'));
    assert.throws(() => assertSafeRelativePath('/etc/passwd'));
    assert.throws(() => assertSafeRelativePath('C:\\Users\\secret'));
    assert.equal(assertSafeRelativePath('src\\app.ts'), 'src/app.ts');
  });

  it('masks and redacts secrets cleanly', () => {
    assert.equal(maskKeyPreview('AIzaSyTest1234567890ABCD'), 'AIzaSy••••••ABCD');
    const redacted = redactSecrets('Failed with AIzaSyTest1234567890ABCD and Bearer tok123');
    assert.equal(redacted.includes('AIzaSyTest'), false);
    assert.equal(redacted.includes('tok123'), false);
  });
});

describe('Mobile Antigravity agent loop & approval gate', () => {
  it('executes safe read tools and blocks unapproved destructive commands', async () => {
    const files = new Map<string, string>([['index.js', 'console.log("hi");']]);
    let commandRan = false;

    const mockDriver: WorkspaceDriver = {
      mode: 'cloud',
      async listFiles() {
        return [...files.keys()].map((path) => ({ path, type: 'file' as const }));
      },
      async readFile(relPath) {
        const content = files.get(relPath);
        if (content === undefined) throw new Error('Not found');
        return { path: relPath, content, sizeBytes: content.length };
      },
      async writeFile(relPath, content) {
        files.set(relPath, content);
        return { path: relPath, sizeBytes: content.length };
      },
      async patchFile(relPath, target, replacement) {
        const current = files.get(relPath) ?? '';
        files.set(relPath, current.replace(target, replacement));
        return { path: relPath, replacements: 1 };
      },
      async deleteFile(relPath) {
        files.delete(relPath);
        return { path: relPath };
      },
      async searchFiles() {
        return [];
      },
      async runCommand() {
        commandRan = true;
        return {
          exitCode: 0,
          stdout: 'ok',
          stderr: '',
          timedOut: false,
          truncated: false,
          driver: 'process',
        };
      },
    };

    let fetchTurn = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetchTurn++;
      if (fetchTurn === 1) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [{ functionCall: { name: 'read_file', args: { path: 'index.js' } } }],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (fetchTurn === 2) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [{ functionCall: { name: 'run_command', args: { command: 'node index.js' } } }],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ text: 'Command was denied by the user, file remains intact.' }],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    try {
      const approvalRequests: string[] = [];
      const result = await runAntigravityAgent({
        apiKey: 'AIzaSyFakeUnitTestKey1234567890',
        model: 'gemini-2.5-flash',
        projectName: 'UnitTest',
        driver: mockDriver,
        history: [],
        userPrompt: 'Read index.js and run it',
        requireWriteApproval: true,
        callbacks: {
          onStep: () => undefined,
          requestApproval: async (approval) => {
            approvalRequests.push(approval.toolName);
            return false; // Deny run_command
          },
        },
      });

      assert.deepEqual(approvalRequests, ['run_command']);
      assert.equal(commandRan, false);
      assert.equal(result.replyText.includes('denied'), true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
