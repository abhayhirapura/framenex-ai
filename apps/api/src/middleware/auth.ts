import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { ProjectModel, UserModel, isValidObjectId } from '../db/models.js';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'admin';
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  project?: InstanceType<typeof ProjectModel>;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function signAuthToken(user: AuthUser): string {
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name, role: user.role },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] }
  );
}

export function verifyAuthToken(token: string): AuthUser | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as {
      sub?: string;
      email?: string;
      name?: string;
      role?: 'user' | 'admin';
    };
    if (!payload.sub || !payload.email) return null;
    return {
      id: payload.sub,
      email: payload.email,
      name: payload.name || 'Creator',
      role: payload.role === 'admin' ? 'admin' : 'user',
    };
  } catch {
    return null;
  }
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  const queryToken = typeof req.query.token === 'string' ? req.query.token : null;
  const rawToken = header?.startsWith('Bearer ') ? header.slice(7).trim() : queryToken;

  if (!rawToken) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const decoded = verifyAuthToken(rawToken);
  if (!decoded) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }

  const exists = await UserModel.exists({ _id: decoded.id });
  if (!exists) {
    res.status(401).json({ error: 'User account not found' });
    return;
  }

  req.user = decoded;
  next();
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required' });
    return;
  }
  next();
}

export async function requireOwnedProject(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const projectId = String(req.params.projectId || req.params.id || '');
  if (!isValidObjectId(projectId)) {
    res.status(400).json({ error: 'Invalid project id' });
    return;
  }

  const project = await ProjectModel.findById(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }

  if (String(project.ownerId) !== req.user?.id && req.user?.role !== 'admin') {
    res.status(403).json({ error: 'Access denied: project belongs to another user' });
    return;
  }

  req.project = project;
  next();
}
