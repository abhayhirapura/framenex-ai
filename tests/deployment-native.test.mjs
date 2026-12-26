import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const nativeScript = 'infrastructure/deploy-native-on-vm.sh';
const wrapperScript = 'scripts/deploy-azure.sh';

test('native deployment scripts remain valid POSIX shell', () => {
  execFileSync('sh', ['-n', nativeScript]);
  execFileSync('sh', ['-n', wrapperScript]);
});

test('Azure wrapper fails before Run Command when target is incomplete', () => {
  assert.throws(
    () => execFileSync('sh', [wrapperScript], { env: { PATH: process.env.PATH } }),
    /AZURE_RESOURCE_GROUP/
  );
});

test('native transaction pins the release and contains rollback safeguards', () => {
  const source = readFileSync(nativeScript, 'utf8');
  assert.match(source, /FRAMENEX_EXPECTED_RELEASE_SHA/);
  assert.match(source, /npm_config_jobs=1/);
  assert.match(source, /systemctl restart/);
  assert.match(source, /systemctl is-active/);
  assert.match(source, /Rollback attempted/);
  assert.match(source, /FRAMENEX_NATIVE_DEPLOYMENT_SUCCESS/);
  assert.match(source, /127\.0\.0\.1:4000\/(livez|readyz)/);
  assert.match(source, /https:\/\//);
});
