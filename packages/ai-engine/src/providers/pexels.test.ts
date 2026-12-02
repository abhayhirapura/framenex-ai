import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { downloadPexelsClip, findPexelsClip } from './pexels.js';

test('selects licensed footage by duration and only accepts approved hosts', async (t) => {
  const previous = process.env.PEXELS_API_KEY;
  process.env.PEXELS_API_KEY = 'fixture-key';
  t.after(() => {
    if (previous === undefined) delete process.env.PEXELS_API_KEY;
    else process.env.PEXELS_API_KEY = previous;
  });
  const candidate = { id: 2, duration: 12, url: 'https://www.pexels.com/video/sample-2/', user: { name: 'Sample credit' },
    video_files: [
      { file_type: 'video/mp4', width: 1280, height: 720, link: 'https://unapproved.example/clip.mp4' },
      { file_type: 'video/mp4', width: 640, height: 360, link: 'https://videos.pexels.com/media/2.mp4' },
    ] };
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.pathname, '/v1/videos/search');
    assert.equal(url.searchParams.get('query'), 'coastal waves');
    assert.equal(options.redirect, 'error');
    return Response.json({ videos: [{ ...candidate, duration: 1 }, candidate] });
  });
  const result = await findPexelsClip('coastal waves', 3500, 'landscape', AbortSignal.timeout(1000));
  assert.equal(result?.source, candidate.video_files[1].link);
  assert.equal(result?.credit, 'Sample credit');
});

test('invalid downloaded video is cleaned up', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-stock-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'bad.mp4');
  t.mock.method(globalThis, 'fetch', async () => new Response('not an mp4'));
  await assert.rejects(downloadPexelsClip('https://videos.pexels.com/bad.mp4', file, 100, AbortSignal.timeout(1000)), /Invalid stock video/);
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
});
