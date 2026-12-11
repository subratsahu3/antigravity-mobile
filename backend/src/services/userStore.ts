import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { hashPassword, verifyPassword } from '../security/crypto.js';
import { assertSafeId } from '../security/pathJail.js';

export type AuthMethod = 'email' | 'phone' | 'username';

export interface UserRecord {
  id: string;
  username: string;
  email?: string;
  phone?: string;
  authType: AuthMethod;
  passwordHash: string;
  createdAt: string;
}

export interface ProjectRecord {
  id: string;
  ownerId: string;
  name: string;
  template: string;
  createdAt: string;
  updatedAt: string;
}

interface StoreData {
  users: UserRecord[];
  projects: ProjectRecord[];
}

export class StoreConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'StoreConflictError';
  }
}

export class StoreNotFoundError extends Error {
  readonly statusCode = 404;
  constructor(message: string) {
    super(message);
    this.name = 'StoreNotFoundError';
  }
}

/**
 * Atomic JSON store for user accounts and project ownership metadata.
 */
export class UserProjectStore {
  private readonly storePath: string;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private readonly dataDir: string) {
    this.storePath = path.join(dataDir, 'store.json');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    try {
      await fs.access(this.storePath);
    } catch {
      const initial: StoreData = { users: [], projects: [] };
      await this.writeAtomically(initial);
    }
  }

  private async readData(): Promise<StoreData> {
    const raw = await fs.readFile(this.storePath, 'utf8');
    return JSON.parse(raw) as StoreData;
  }

  private async writeAtomically(data: StoreData): Promise<void> {
    const tmpPath = `${this.storePath}.${randomUUID()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fs.rename(tmpPath, this.storePath);
  }

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async createUser(
    identifier: string,
    password: string,
    authType: AuthMethod = 'username'
  ): Promise<UserRecord> {
    const normalized = normalizeIdentifier(identifier, authType);
    return this.withLock(async () => {
      const data = await this.readData();
      const duplicate = data.users.some((u) => {
        if (authType === 'email') return u.email === normalized || u.username === normalized;
        if (authType === 'phone') return u.phone === normalized || u.username === normalized;
        return u.username === normalized;
      });
      if (duplicate) {
        throw new StoreConflictError(
          authType === 'email'
            ? 'An account with this email already exists'
            : authType === 'phone'
            ? 'An account with this mobile number already exists'
            : 'Username already exists'
        );
      }
      const user: UserRecord = {
        id: `usr_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
        username: normalized,
        authType,
        ...(authType === 'email' ? { email: normalized } : {}),
        ...(authType === 'phone' ? { phone: normalized } : {}),
        passwordHash: hashPassword(password),
        createdAt: new Date().toISOString(),
      };
      data.users.push(user);
      await this.writeAtomically(data);
      return user;
    });
  }

  async authenticateUser(
    identifier: string,
    password: string,
    authType?: AuthMethod
  ): Promise<UserRecord | null> {
    const detectedType = authType ?? detectAuthType(identifier);
    const normalized = normalizeIdentifier(identifier, detectedType);
    const data = await this.readData();
    const user = data.users.find(
      (u) =>
        u.username === normalized ||
        (u.email !== undefined && u.email === normalized) ||
        (u.phone !== undefined && u.phone === normalized)
    );
    if (!user) {
      // Constant-time work even for unknown users to hinder account enumeration timing
      hashPassword(password);
      return null;
    }
    return verifyPassword(password, user.passwordHash) ? user : null;
  }

  async listProjects(ownerId: string): Promise<ProjectRecord[]> {
    assertSafeId(ownerId, 'ownerId');
    const data = await this.readData();
    return data.projects.filter((p) => p.ownerId === ownerId);
  }

  async getProject(ownerId: string, projectId: string): Promise<ProjectRecord> {
    assertSafeId(ownerId, 'ownerId');
    assertSafeId(projectId, 'projectId');
    const data = await this.readData();
    const project = data.projects.find((p) => p.id === projectId && p.ownerId === ownerId);
    if (!project) {
      throw new StoreNotFoundError('Project not found');
    }
    return project;
  }

  async createProject(ownerId: string, name: string, template: string): Promise<ProjectRecord> {
    assertSafeId(ownerId, 'ownerId');
    return this.withLock(async () => {
      const data = await this.readData();
      const now = new Date().toISOString();
      const project: ProjectRecord = {
        id: `prj_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
        ownerId,
        name: name.trim(),
        template,
        createdAt: now,
        updatedAt: now,
      };
      data.projects.push(project);
      await this.writeAtomically(data);
      return project;
    });
  }

  async touchProject(ownerId: string, projectId: string): Promise<void> {
    assertSafeId(ownerId, 'ownerId');
    assertSafeId(projectId, 'projectId');
    await this.withLock(async () => {
      const data = await this.readData();
      const project = data.projects.find((p) => p.id === projectId && p.ownerId === ownerId);
      if (project) {
        project.updatedAt = new Date().toISOString();
        await this.writeAtomically(data);
      }
    });
  }

  async deleteProject(ownerId: string, projectId: string): Promise<void> {
    assertSafeId(ownerId, 'ownerId');
    assertSafeId(projectId, 'projectId');
    await this.withLock(async () => {
      const data = await this.readData();
      const idx = data.projects.findIndex((p) => p.id === projectId && p.ownerId === ownerId);
      if (idx === -1) {
        throw new StoreNotFoundError('Project not found');
      }
      data.projects.splice(idx, 1);
      await this.writeAtomically(data);
    });
  }

  async deleteUserAndProjects(userId: string): Promise<void> {
    assertSafeId(userId, 'userId');
    await this.withLock(async () => {
      const data = await this.readData();
      const existed = data.users.some((u) => u.id === userId);
      if (!existed) {
        throw new StoreNotFoundError('User account not found');
      }
      data.users = data.users.filter((u) => u.id !== userId);
      data.projects = data.projects.filter((p) => p.ownerId !== userId);
      await this.writeAtomically(data);
    });
  }
}

export function normalizePhone(raw: string): string {
  const cleaned = raw.trim().replace(/[\s()-]/g, '');
  return cleaned;
}

export function detectAuthType(raw: string): AuthMethod {
  const trimmed = raw.trim();
  if (trimmed.includes('@')) return 'email';
  if (/^\+?[0-9\s()-]{8,20}$/.test(trimmed)) return 'phone';
  return 'username';
}

export function normalizeIdentifier(raw: string, authType: AuthMethod): string {
  if (authType === 'phone') {
    return normalizePhone(raw);
  }
  return raw.trim().toLowerCase();
}

