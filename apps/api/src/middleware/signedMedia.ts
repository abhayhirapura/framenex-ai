import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const mediaPathPattern = /^\/api\/(?:media\/[a-f0-9]{24}\/(?:stream|thumbnail)|exports\/[a-f0-9]{24}\/(?:download|review-stream)|projects\/[a-f0-9]{24}\/captions\.(?:srt|vtt))$/;
const audience = 'framenex-media';
const configuredLifetime = Number(process.env.MEDIA_GRANT_TTL_SECONDS);
export const mediaGrantLifetimeSeconds =
  Number.isSafeInteger(configuredLifetime) && configuredLifetime >= 10 && configuredLifetime <= 600
    ? configuredLifetime : 600;

export function signMediaGrant(path: string, userId: string, secret = env.JWT_SECRET): string {
  if (!mediaPathPattern.test(path)) throw new Error('Invalid media path');
  return jwt.sign({ path }, secret, {
    algorithm: 'HS256',
    audience,
    subject: userId,
    expiresIn: mediaGrantLifetimeSeconds,
  });
}

export function verifyMediaGrant(token: string, path: string, secret = env.JWT_SECRET): string | null {
  if (!mediaPathPattern.test(path)) return null;
  try {
    const claims = jwt.verify(token, secret, { algorithms: ['HS256'], audience });
    if (typeof claims !== 'object' || claims.path !== path || typeof claims.exp !== 'number') return null;
    return typeof claims.sub === 'string' && /^[a-f0-9]{24}$/.test(claims.sub) ? claims.sub : null;
  } catch {
    return null;
  }
}

