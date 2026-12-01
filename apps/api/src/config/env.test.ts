import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

function loadProductionConfig(secret: string): void {
  const configUrl = new URL('./env.js', import.meta.url).href;
  execFileSync(process.execPath, ['--input-type=module', '--eval', `await import(${JSON.stringify(configUrl)})`], {
    shell: false,
    env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: secret },
    stdio: 'pipe',
  });
}

test('production configuration rejects missing, placeholder, and weak JWT secrets', () => {
  for (const secret of ['', 'short', 'framenex-local-dev-secret-change-in-production', 'replace-with-a-random-64-char-secret-for-local-dev', 'a'.repeat(64)]) {
    assert.throws(() => loadProductionConfig(secret), /Production JWT_SECRET must be a randomly generated secret/);
  }
});

test('production configuration accepts a generated signing secret', () => {
  assert.doesNotThrow(() => loadProductionConfig(randomBytes(32).toString('hex')));
});
