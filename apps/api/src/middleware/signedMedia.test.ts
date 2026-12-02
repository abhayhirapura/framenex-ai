import assert from 'node:assert/strict';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';
import { mediaGrantLifetimeSeconds, signMediaGrant, verifyMediaGrant } from './signedMedia.js';

const path = '/api/media/0123456789abcdef01234567/stream';
const user = '1123456789abcdef01234567';
const secret = 'test-only signing key';

test('a signed grant is short-lived and bound to one media action', () => {
  const grant = signMediaGrant(path, user, secret);
  assert.equal(verifyMediaGrant(grant, path, secret), user);
  const claims = jwt.decode(grant) as jwt.JwtPayload;
  assert.equal(claims.exp! - claims.iat!, mediaGrantLifetimeSeconds);
  for (const target of [
    path.replace('stream', 'thumbnail'),
    path.replace('0123456789abcdef01234567', '2123456789abcdef01234567'),
    '/api/auth/me',
  ]) assert.equal(verifyMediaGrant(grant, target, secret), null);
  assert.equal(verifyMediaGrant(grant, path, 'different secret'), null);
});

test('expired grants and session-shaped tokens do not authorize a stream', () => {
  const expired = jwt.sign({ path }, secret, { audience: 'framenex-media', subject: user, expiresIn: -1 });
  const session = jwt.sign({ path, email: 'user@example.test' }, secret, { subject: user, expiresIn: 600 });
  assert.equal(verifyMediaGrant(expired, path, secret), null);
  assert.equal(verifyMediaGrant(session, path, secret), null);
});

test('review playback grants cannot be reused for an export download or a different render', () => {
  const path = '/api/exports/0123456789abcdef01234567/review-stream';
  const grant = signMediaGrant(path, user, secret);
  assert.equal(verifyMediaGrant(grant, path, secret), user);
  assert.equal(verifyMediaGrant(grant, path.replace('review-stream', 'download'), secret), null);
  assert.equal(verifyMediaGrant(grant, path.replace('0123456789abcdef01234567', '2123456789abcdef01234567'), secret), null);
});
