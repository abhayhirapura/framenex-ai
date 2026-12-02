import assert from 'node:assert/strict';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { signAuthToken, verifyAuthToken } from './auth.js';

test('session verifier requires the application algorithm, expiry, and a valid account ID', () => {
  const account = { id: '1123456789abcdef01234567', email: 'user@example.test', name: 'Creator', role: 'user' as const };
  const claims = { sub: account.id, email: account.email, name: account.name, role: account.role };
  assert.deepEqual(verifyAuthToken(signAuthToken(account)), account);
  assert.equal(verifyAuthToken(jwt.sign(claims, env.JWT_SECRET)), null);
  assert.equal(verifyAuthToken(jwt.sign(claims, env.JWT_SECRET, { algorithm: 'HS384', expiresIn: 600 })), null);
  assert.equal(verifyAuthToken(jwt.sign({ ...claims, sub: 'invalid' }, env.JWT_SECRET, { expiresIn: 600 })), null);
  assert.equal(verifyAuthToken(jwt.sign(claims, env.JWT_SECRET, { audience: 'framenex-media', expiresIn: 600 })), null);
});
