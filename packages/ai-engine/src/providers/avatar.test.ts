import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AvatarRequestSchema, generateAvatarVideo, getAvatarProfiles } from './avatar.js';

test('Avatar Studio requires consent and imports a bounded HeyGen result through the provider adapter', async (t) => {
  const config = {
    HEYGEN_GENERATION_ENABLED: 'true', HEYGEN_API_KEY: 'test-only-avatar-secret',
    HEYGEN_ALLOWED_ACCOUNT_IDS: 'account01',
    HEYGEN_AVATAR_PROFILES: JSON.stringify([{ id: 'stock', label: 'Studio presenter', avatarId: 'avatar_01', voiceId: 'voice_01' }]),
  };
  const original = Object.fromEntries(Object.keys(config).map((name) => [name, process.env[name]]));
  Object.assign(process.env, config);
  const dir = await mkdtemp(join(tmpdir(), 'framenex-avatar-'));
  try {
    assert.deepEqual(getAvatarProfiles('account01'), [{ id: 'stock', label: 'Studio presenter' }]);
    assert.deepEqual(getAvatarProfiles('other'), []);
    assert.equal(AvatarRequestSchema.safeParse({ profileId: 'stock', title: 'Demo', script: 'Hello', consent: false }).success, false);
    const request = AvatarRequestSchema.parse({
      profileId: 'stock', title: 'Demo', script: 'Hello', consent: true, backgroundColor: '#112233', burnCaptions: true,
    });
    const urls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: string | URL, options?: RequestInit) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith('/v3/videos')) {
        const headers = new Headers(options?.headers);
        assert.equal(headers.get('idempotency-key'), 'job-123');
        assert.equal(headers.get('x-api-key'), config.HEYGEN_API_KEY);
        const payload = JSON.parse(String(options?.body));
        assert.equal(payload.avatar_id, 'avatar_01');
        assert.equal(payload.voice_id, 'voice_01');
        assert.deepEqual(payload.background, { type: 'color', value: '#112233' });
        assert.deepEqual(payload.caption, { file_format: 'srt', style: 'default' });
        return Response.json({ data: { video_id: 'v_123' } });
      }
      if (url.endsWith('/v_123')) {
        return Response.json({ data: { status: 'completed', video_url: 'https://files.heygen.ai/video/result.mp4' } });
      }
      assert.equal(new Headers(options?.headers).has('x-api-key'), false);
      assert.equal(options?.redirect, 'error');
      return new Response('fixture bytes');
    });
    const output = join(dir, 'mock.mp4');
    const stages: string[] = [];
    await generateAvatarVideo(request, 'account01', 'job-123', output, async (stage) => { stages.push(stage); }, new AbortController().signal);
    assert.equal(await readFile(output, 'utf8'), 'fixture bytes');
    assert.equal(urls.length, 3);
    assert.deepEqual(stages, ['Downloading avatar video']);
  } finally {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
