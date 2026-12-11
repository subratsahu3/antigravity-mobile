import type { NextFunction, Request, Response } from 'express';
import { verifyJwt, type JwtPayload } from '../security/crypto.js';

export interface AuthenticatedRequest extends Request {
  auth?: JwtPayload;
}

export function requireAuth(jwtSecret: string) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing or invalid Authorization header' });
      return;
    }

    const token = authHeader.slice(7).trim();
    const payload = verifyJwt(token, jwtSecret);
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired authentication token' });
      return;
    }

    req.auth = payload;
    next();
  };
}
