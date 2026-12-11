import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { hashPassword, redactSecrets, signJwt, verifyJwt, verifyPassword } from './security/crypto.js';
import { PathSecurityError, resolveInJail } from './security/pathJail.js';
import { SsrfSecurityError, validateSafeGitUrl } from './security/ssrfGuard.js';
import { SandboxCommandError, SandboxRunner, tokenizeCommand } from './services/sandboxRunner.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Security primitives', () => {
  it('hashes and verifies passwords safely with unique salts', () => {
    const h1 = hashPassword('super-secure-pass-123');
    const h2 = hashPassword('super-secure-pass-123');
    assert.notEqual(h1, h2);
    assert.equal(verifyPassword('super-secure-pass-123', h1), true);
    assert.equal(verifyPassword('wrong-pass', h1), false);
  });

  it('signs and verifies HS256 JWTs and rejects tampering', () => {
    const secret = 'a'.repeat(64);
    const token = signJwt({ sub: 'usr_123', username: 'alice' }, secret, 300);
    const payload = verifyJwt(token, secret);
    assert.equal(payload?.sub, 'usr_123');
    assert.equal(payload?.username, 'alice');

    const tampered = `${token.slice(0, -4)}xxxx`;
    assert.equal(verifyJwt(tampered, secret), null);
    assert.equal(verifyJwt(token, 'b'.repeat(64)), null);
  });

  it('redacts API keys and bearer tokens', () => {
    const raw = 'Error calling AIzaSyD1234567890abcdef1234567890 with Bearer my.jwt.token';
    const clean = redactSecrets(raw);
    assert.equal(clean.includes('AIzaSyD'), false);
    assert.equal(clean.includes('my.jwt.token'), false);
    assert.equal(clean.includes('[REDACTED_GEMINI_KEY]'), true);
    assert.equal(clean.includes('Bearer [REDACTED_TOKEN]'), true);
  });

  it('blocks directory traversal and absolute paths in pathJail', async () => {
    const root = await makeTempDir('jail-');
    await assert.rejects(() => resolveInJail(root, '../secret.txt'), PathSecurityError);
    await assert.rejects(() => resolveInJail(root, '/etc/passwd'), PathSecurityError);
    await assert.rejects(() => resolveInJail(root, 'C:\\Windows\\win.ini'), PathSecurityError);
    await assert.rejects(() => resolveInJail(root, 'a\0b.txt'), PathSecurityError);

    const okPath = await resolveInJail(root, 'src/index.ts');
    assert.equal(okPath.startsWith(await fs.realpath(root)), true);
  });

  it('blocks SSRF URLs and DNS rebinding to private IPs', async () => {
    const publicDns = (async () => [{ address: '140.82.121.4', family: 4 }]) as unknown as Parameters<
      typeof validateSafeGitUrl
    >[1];
    const rebindDns = (async () => [{ address: '127.0.0.1', family: 4 }]) as unknown as Parameters<
      typeof validateSafeGitUrl
    >[1];

    await assert.rejects(() => validateSafeGitUrl('http://github.com/a/b.git', publicDns), SsrfSecurityError);
    await assert.rejects(() => validateSafeGitUrl('file:///etc/passwd', publicDns), SsrfSecurityError);
    await assert.rejects(
      () => validateSafeGitUrl('https://169.254.169.254/latest/meta-data', publicDns),
      SsrfSecurityError
    );
    await assert.rejects(() => validateSafeGitUrl('https://localhost/repo.git', publicDns), SsrfSecurityError);
    await assert.rejects(
      () => validateSafeGitUrl('https://rebind.example/repo.git', rebindDns),
      SsrfSecurityError
    );

    const ok = await validateSafeGitUrl('https://github.com/octocat/Hello-World.git', publicDns);
    assert.equal(ok.hostname, 'github.com');
  });

  it('blocks shell injection and strips host secrets in sandboxRunner', async () => {
    assert.throws(() => tokenizeCommand('node index.js; cat /etc/passwd'), SandboxCommandError);
    assert.throws(() => tokenizeCommand('node index.js && whoami'), SandboxCommandError);

    const root = await makeTempDir('sbx-');
    await fs.writeFile(
      path.join(root, 'envcheck.js'),
      'console.log(process.env.JWT_SECRET || "NO_SECRET");'
    );

    process.env.JWT_SECRET = 'top-secret-host-value';
    const runner = new SandboxRunner('process', 'node:22-alpine', 5000, 65536);

    await assert.rejects(() => runner.run(root, 'sh -c id'), SandboxCommandError);
    await assert.rejects(() => runner.run(root, 'git -c core.sshCommand=id status'), SandboxCommandError);

    const res = await runner.run(root, 'node envcheck.js');
    assert.equal(res.exitCode, 0);
    assert.equal(res.stdout.trim(), 'NO_SECRET');
  });

  it('requires strong JWT_SECRET in production config', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'too-short' }), /FATAL/);
  });
});

describe('API integration & tenant isolation', () => {
  it('supports auth, project files, patching, execution approval, and cross-tenant isolation', async () => {
    const dataDir = await makeTempDir('api-data-');
    const config = loadConfig({
      NODE_ENV: 'test',
      DATA_DIR: dataDir,
      JWT_SECRET: 'z'.repeat(64),
      SANDBOX_DRIVER: 'process',
    });

    const app = await createApp(config);
    const server = app.listen(0);
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const regA = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice_dev', password: 'Password123!' }),
      });
      assert.equal(regA.status, 201);
      const authA = (await regA.json()) as { token: string };

      const regB = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bob_dev', password: 'Password123!' }),
      });
      assert.equal(regB.status, 201);
      const authB = (await regB.json()) as { token: string };

      const createPrj = await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authA.token}`,
        },
        body: JSON.stringify({ name: 'Mobile Demo', template: 'node-ts' }),
      });
      assert.equal(createPrj.status, 201);
      const { project } = (await createPrj.json()) as { project: { id: string } };

      const bobRead = await fetch(`${base}/api/projects/${project.id}/files`, {
        headers: { Authorization: `Bearer ${authB.token}` },
      });
      assert.equal(bobRead.status, 404);

      const traversal = await fetch(
        `${base}/api/projects/${project.id}/file?path=../../store.json`,
        { headers: { Authorization: `Bearer ${authA.token}` } }
      );
      assert.equal(traversal.status, 400);

      const patchRes = await fetch(`${base}/api/projects/${project.id}/patch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authA.token}`,
        },
        body: JSON.stringify({
          path: 'index.js',
          target: "greet(name = 'Antigravity')",
          replacement: "greet(name = 'VerifiedMobile')",
        }),
      });
      assert.equal(patchRes.status, 200);

      const unapprovedExec = await fetch(`${base}/api/projects/${project.id}/exec`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authA.token}`,
        },
        body: JSON.stringify({ command: 'node index.js', approved: false }),
      });
      assert.equal(unapprovedExec.status, 400);

      const execRes = await fetch(`${base}/api/projects/${project.id}/exec`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authA.token}`,
        },
        body: JSON.stringify({ command: 'node index.js', approved: true }),
      });
      assert.equal(execRes.status, 200);
      const execBody = (await execRes.json()) as { exitCode: number; stdout: string };
      assert.equal(execBody.exitCode, 0);
      assert.equal(execBody.stdout.includes('Hello from VerifiedMobile Mobile Sandbox!'), true);

      // 6. Gmail & Mobile number registration + login + dev CORS
      const gmailReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:8081',
        },
        body: JSON.stringify({
          authType: 'email',
          identifier: 'Developer@Gmail.com',
          password: 'Password123!',
        }),
      });
      assert.equal(gmailReg.status, 201);
      assert.equal(gmailReg.headers.get('access-control-allow-origin'), 'http://localhost:8081');
      const gmailData = (await gmailReg.json()) as {
        token: string;
        user: { authType: string; email: string };
      };
      assert.equal(gmailData.user.authType, 'email');
      assert.equal(gmailData.user.email, 'developer@gmail.com');

      const gmailLogin = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authType: 'email',
          identifier: 'developer@gmail.com',
          password: 'Password123!',
        }),
      });
      assert.equal(gmailLogin.status, 200);

      const phoneReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authType: 'phone',
          identifier: '+91 98765-43210',
          password: 'Password123!',
        }),
      });
      assert.equal(phoneReg.status, 201);
      const phoneData = (await phoneReg.json()) as {
        user: { authType: string; phone: string };
      };
      assert.equal(phoneData.user.authType, 'phone');
      assert.equal(phoneData.user.phone, '+919876543210');

      const phoneLogin = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authType: 'phone',
          identifier: '+919876543210',
          password: 'Password123!',
        }),
      });
      assert.equal(phoneLogin.status, 200);

      const badEmail = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authType: 'email',
          identifier: 'not-an-email',
          password: 'Password123!',
        }),
      });
      assert.equal(badEmail.status, 400);

      // 7. Full account & workspace data deletion (Play Store / App Store privacy requirement)
      const phoneLoginBody = (await phoneLogin.json()) as { token: string; user: { id: string } };
      const phoneProj = await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${phoneLoginBody.token}`,
        },
        body: JSON.stringify({ name: 'Private Phone Proj', template: 'blank' }),
      });
      assert.equal(phoneProj.status, 201);

      const delAcct = await fetch(`${base}/api/auth/account`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${phoneLoginBody.token}` },
      });
      assert.equal(delAcct.status, 200);

      // Deleted user cannot log back in and workspace directory is removed from disk
      const loginAfterDel = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authType: 'phone',
          identifier: '+919876543210',
          password: 'Password123!',
        }),
      });
      assert.equal(loginAfterDel.status, 401);
      await assert.rejects(() =>
        fs.access(path.join(dataDir, 'workspaces', phoneLoginBody.user.id))
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
