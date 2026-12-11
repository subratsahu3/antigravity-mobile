import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/authMiddleware.js';
import { signJwt } from '../security/crypto.js';
import {
  detectAuthType,
  normalizePhone,
  type AuthMethod,
  type UserProjectStore,
} from '../services/userStore.js';
import type { WorkspaceService } from '../services/workspaceService.js';

const EmailSchema = z.string().trim().email('Enter a valid email address (e.g. name@gmail.com)').max(128);
const PhoneSchema = z
  .string()
  .trim()
  .transform(normalizePhone)
  .refine((v) => /^\+?[0-9]{8,15}$/.test(v), 'Enter a valid mobile number (8-15 digits, optional +)');
const UsernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[a-zA-Z0-9_.-]+$/, 'Username may contain letters, numbers, _, ., -');

const AuthRequestSchema = z
  .object({
    authType: z.enum(['email', 'phone', 'username']).optional(),
    identifier: z.string().trim().min(1).max(128).optional(),
    email: z.string().trim().min(1).max(128).optional(),
    phone: z.string().trim().min(1).max(32).optional(),
    username: z.string().trim().min(1).max(128).optional(),
    password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  })
  .transform((data, ctx) => {
    const rawIdentifier = data.identifier ?? data.email ?? data.phone ?? data.username;
    if (!rawIdentifier) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Email, mobile number, or username is required',
      });
      return z.NEVER;
    }

    const authType: AuthMethod =
      data.authType ??
      (data.email ? 'email' : data.phone ? 'phone' : detectAuthType(rawIdentifier));

    if (authType === 'email') {
      const parsed = EmailSchema.safeParse(rawIdentifier);
      if (!parsed.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: parsed.error.issues[0]?.message ?? 'Invalid email',
        });
        return z.NEVER;
      }
      return { authType, identifier: parsed.data, password: data.password };
    }

    if (authType === 'phone') {
      const parsed = PhoneSchema.safeParse(rawIdentifier);
      if (!parsed.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: parsed.error.issues[0]?.message ?? 'Invalid mobile number',
        });
        return z.NEVER;
      }
      return { authType, identifier: parsed.data, password: data.password };
    }

    const parsed = UsernameSchema.safeParse(rawIdentifier);
    if (!parsed.success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: parsed.error.issues[0]?.message ?? 'Invalid username',
      });
      return z.NEVER;
    }
    return { authType, identifier: parsed.data, password: data.password };
  });

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };
}

export function createAuthRouter(
  store: UserProjectStore,
  workspace: WorkspaceService,
  config: AppConfig
): Router {
  const router = Router();

  router.post(
    '/register',
    asyncHandler(async (req, res) => {
      const { authType, identifier, password } = AuthRequestSchema.parse(req.body);
      const user = await store.createUser(identifier, password, authType);
      const token = signJwt(
        { sub: user.id, username: user.username },
        config.jwtSecret,
        config.jwtTtlSeconds
      );
      res.status(201).json({
        token,
        expiresIn: config.jwtTtlSeconds,
        user: {
          id: user.id,
          username: user.username,
          authType: user.authType,
          email: user.email,
          phone: user.phone,
        },
      });
    })
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const { authType, identifier, password } = AuthRequestSchema.parse(req.body);
      const user = await store.authenticateUser(identifier, password, authType);
      if (!user) {
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }
      const token = signJwt(
        { sub: user.id, username: user.username },
        config.jwtSecret,
        config.jwtTtlSeconds
      );
      res.json({
        token,
        expiresIn: config.jwtTtlSeconds,
        user: {
          id: user.id,
          username: user.username,
          authType: user.authType,
          email: user.email,
          phone: user.phone,
        },
      });
    })
  );

  router.delete(
    '/account',
    requireAuth(config.jwtSecret),
    asyncHandler(async (req, res) => {
      const auth = (req as AuthenticatedRequest).auth!;
      await workspace.deleteUserWorkspaces(auth.sub);
      await store.deleteUserAndProjects(auth.sub);
      res.json({ deleted: true });
    })
  );

  return router;
}
