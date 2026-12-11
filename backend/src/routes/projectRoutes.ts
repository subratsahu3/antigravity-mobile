import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../middleware/authMiddleware.js';
import { validateSafeGitUrl } from '../security/ssrfGuard.js';
import type { SandboxRunner } from '../services/sandboxRunner.js';
import type { UserProjectStore } from '../services/userStore.js';
import type { WorkspaceService } from '../services/workspaceService.js';

const CreateProjectSchema = z.object({
  name: z.string().trim().min(1).max(64),
  template: z.enum(['node-ts', 'python', 'blank']).default('node-ts'),
});

const WriteFileSchema = z.object({
  path: z.string().trim().min(1).max(256),
  content: z.string(),
});

const PatchFileSchema = z.object({
  path: z.string().trim().min(1).max(256),
  target: z.string().min(1),
  replacement: z.string(),
  replaceAll: z.boolean().optional().default(false),
});

const ExecSchema = z.object({
  command: z.string().trim().min(1).max(512),
  approved: z.literal(true, {
    errorMap: () => ({ message: 'Explicit user approval (approved: true) is required for command execution' }),
  }),
});

const GitCloneSchema = z.object({
  url: z.string().trim().min(1).max(512),
  targetDir: z.string().trim().min(1).max(128).optional(),
  approved: z.literal(true, {
    errorMap: () => ({ message: 'Explicit user approval (approved: true) is required for git clone' }),
  }),
});

function asyncHandler(
  fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req as AuthenticatedRequest, res, next).catch(next);
  };
}

function getParam(value: string | string[] | undefined): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value[0]) return value[0];
  return '';
}

export function createProjectRouter(
  store: UserProjectStore,
  workspace: WorkspaceService,
  sandbox: SandboxRunner,
  jwtSecret: string
): Router {
  const router = Router();
  router.use(requireAuth(jwtSecret));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const projects = await store.listProjects(req.auth!.sub);
      res.json({ projects });
    })
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const { name, template } = CreateProjectSchema.parse(req.body);
      const project = await store.createProject(req.auth!.sub, name, template);
      await workspace.initProjectWorkspace(req.auth!.sub, project.id, template, name);
      res.status(201).json({ project });
    })
  );

  router.delete(
    '/:projectId',
    asyncHandler(async (req, res) => {
      const projectId = getParam(req.params.projectId);
      await store.getProject(req.auth!.sub, projectId);
      await workspace.deleteProjectWorkspace(req.auth!.sub, projectId);
      await store.deleteProject(req.auth!.sub, projectId);
      res.json({ deleted: projectId });
    })
  );

  router.get(
    '/:projectId/files',
    asyncHandler(async (req, res) => {
      const projectId = getParam(req.params.projectId);
      await store.getProject(req.auth!.sub, projectId);
      const root = workspace.getProjectRoot(req.auth!.sub, projectId);
      const files = await workspace.listFiles(root);
      res.json({ files });
    })
  );

  router.get(
    '/:projectId/file',
    asyncHandler(async (req, res) => {
      const projectId = getParam(req.params.projectId);
      const relPath = z.string().trim().min(1).max(256).parse(req.query.path);
      await store.getProject(req.auth!.sub, projectId);
      const root = workspace.getProjectRoot(req.auth!.sub, projectId);
      const file = await workspace.readFile(root, relPath);
      res.json(file);
    })
  );

  router.put(
    '/:projectId/file',
    asyncHandler(async (req, res) => {
      const projectId = getParam(req.params.projectId);
      const { path: relPath, content } = WriteFileSchema.parse(req.body);
      await store.getProject(req.auth!.sub, projectId);
      const root = workspace.getProjectRoot(req.auth!.sub, projectId);
      const result = await workspace.writeFile(root, relPath, content);
      await store.touchProject(req.auth!.sub, projectId);
      res.json(result);
    })
  );

  router.post(
    '/:projectId/patch',
    asyncHandler(async (req, res) => {
      const projectId = getParam(req.params.projectId);
      const { path: relPath, target, replacement, replaceAll } = PatchFileSchema.parse(req.body);
      await store.getProject(req.auth!.sub, projectId);
      const root = workspace.getProjectRoot(req.auth!.sub, projectId);
      const result = await workspace.patchFile(root, relPath, target, replacement, replaceAll);
      await store.touchProject(req.auth!.sub, projectId);
      res.json(result);
    })
  );

  router.delete(
    '/:projectId/file',
    asyncHandler(async (req, res) => {
      const projectId = getParam(req.params.projectId);
      const relPath = z.string().trim().min(1).max(256).parse(req.query.path);
      await store.getProject(req.auth!.sub, projectId);
      const root = workspace.getProjectRoot(req.auth!.sub, projectId);
      const result = await workspace.deleteFile(root, relPath);
      await store.touchProject(req.auth!.sub, projectId);
      res.json(result);
    })
  );

  router.get(
    '/:projectId/search',
    asyncHandler(async (req, res) => {
      const projectId = getParam(req.params.projectId);
      const query = z.string().trim().min(1).max(128).parse(req.query.q);
      await store.getProject(req.auth!.sub, projectId);
      const root = workspace.getProjectRoot(req.auth!.sub, projectId);
      const matches = await workspace.searchFiles(root, query);
      res.json({ matches });
    })
  );

  router.post(
    '/:projectId/exec',
    asyncHandler(async (req, res) => {
      const projectId = getParam(req.params.projectId);
      const { command } = ExecSchema.parse(req.body);
      await store.getProject(req.auth!.sub, projectId);
      const root = workspace.getProjectRoot(req.auth!.sub, projectId);
      const result = await sandbox.run(root, command);
      res.json(result);
    })
  );

  router.post(
    '/:projectId/git/clone',
    asyncHandler(async (req, res) => {
      const projectId = getParam(req.params.projectId);
      const { url, targetDir } = GitCloneSchema.parse(req.body);
      await store.getProject(req.auth!.sub, projectId);
      const safeUrl = await validateSafeGitUrl(url);
      const root = workspace.getProjectRoot(req.auth!.sub, projectId);
      const safeTarget = targetDir ? targetDir.replace(/[^a-zA-Z0-9._-]/g, '') : 'repo';
      if (!safeTarget || safeTarget === '.' || safeTarget === '..') {
        res.status(400).json({ error: 'Invalid targetDir name' });
        return;
      }
      const result = await sandbox.runGitArgs(root, [
        'clone',
        '--depth=1',
        '--',
        safeUrl.toString(),
        safeTarget,
      ]);
      await store.touchProject(req.auth!.sub, projectId);
      res.json(result);
    })
  );

  return router;
}
