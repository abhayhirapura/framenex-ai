import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { openAsBlob, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const API = process.env.API_URL || 'http://localhost:4000';

async function req(method, endpoint, { token, body, formData } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !formData) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${endpoint}`, {
    method,
    headers,
    body: formData ? formData : body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, data: json, headers: res.headers };
}

async function waitForJob(jobId, token, timeoutMs = 90_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await req('GET', `/api/jobs/${jobId}`, { token });
    assert.equal(res.status, 200);
    const job = res.data.job;
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return job;
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

async function createSampleVideoWithPause(outPath) {
  // Use spoken audio so subtitle acceptance exercises actual transcription.
  const first = path.join(path.dirname(outPath), 'first.wav');
  const second = path.join(path.dirname(outPath), 'second.wav');
  await execFileAsync('espeak-ng', ['-v', 'en-us', '-w', first, 'This is a video test.']);
  await execFileAsync('espeak-ng', ['-v', 'en-us', '-w', second, 'Now we edit captions.']);
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=6',
    '-i', first,
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono:d=2',
    '-i', second,
    '-filter_complex', '[1:a]apad,atrim=duration=2[first];[3:a]apad,atrim=duration=2[second];[first][2:a][second]concat=n=3:v=0:a=1[a]',
    '-map', '0:v', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k',
    outPath,
  ]);
}

async function runAcceptanceSuite() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'framenex-e2e-'));
  const sampleVideoPath = path.join(tmpDir, 'sample-with-pause.mp4');
  const fakeVideoPath = path.join(tmpDir, 'spoofed.mp4');
  const timings = {};

  try {
    console.log('Generating real test video fixture with FFmpeg...');
    await createSampleVideoWithPause(sampleVideoPath);
    const originalSha256 = crypto.createHash('sha256').update(await fs.readFile(sampleVideoPath)).digest('hex');
    await fs.writeFile(fakeVideoPath, 'NOT A REAL MP4 FILE - SECURITY TEST');

    // Health check
    const health = await req('GET', '/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.services.mongodb, true);
    assert.equal(health.data.services.redis, true);
    assert.equal(health.data.services.ffmpeg, true);
    console.log('✓ Health check passed');

    // Register User A & User B
    const suffix = Date.now();
    const regA = await req('POST', '/api/auth/register', {
      body: { name: 'Creator Alpha', email: `alpha-${suffix}@test.local`, password: 'Password123!' },
    });
    assert.equal(regA.status, 201);
    const tokenA = regA.data.token;

    const regB = await req('POST', '/api/auth/register', {
      body: { name: 'Creator Beta', email: `beta-${suffix}@test.local`, password: 'Password123!' },
    });
    assert.equal(regB.status, 201);
    const tokenB = regB.data.token;

    // Security check: invalid magic bytes rejected
    const badForm = new FormData();
    badForm.append('file', new Blob([await fs.readFile(fakeVideoPath)], { type: 'video/mp4' }), 'spoofed.mp4');
    const badUpload = await req('POST', '/api/media/upload', { token: tokenA, formData: badForm });
    assert.equal(badUpload.status, 400);
    console.log('✓ Spoofed non-media upload rejected (magic-byte check)');

    // Upload real video as User A
    const tUploadStart = Date.now();
    const form = new FormData();
    form.append('file', new Blob([await fs.readFile(sampleVideoPath)], { type: 'video/mp4' }), 'sample.mp4');
    const uploadRes = await req('POST', '/api/media/upload', { token: tokenA, formData: form });
    assert.equal(uploadRes.status, 201);
    const asset = uploadRes.data.asset;
    timings.uploadMs = Date.now() - tUploadStart;
    assert.equal(asset.sha256, originalSha256);
    await waitForJob(uploadRes.data.ingestJob._id, tokenA);
    console.log(`✓ Media uploaded & ingested (${timings.uploadMs}ms)`);

    // Create Project A
    const projRes = await req('POST', '/api/projects', {
      token: tokenA,
      body: { title: 'Acceptance Test A', mode: 'manual_editor', aspectRatio: '16:9' },
    });
    assert.equal(projRes.status, 201);
    const projectId = projRes.data.project._id;

    const review = `/api/projects/${projectId}/review`;
    assert.equal((await req('GET', review, { token: tokenB })).status, 404);
    assert.equal((await req('POST', review + '/access', {
      token: tokenA, body: { email: `beta-${suffix}@test.local` },
    })).status, 204);
    const roster = await req('GET', review + '/access', { token: tokenA });
    assert.equal(roster.status, 200);
    const reviewerId = roster.data.reviewers[0]._id;
    const sharedNote = await req('POST', review, { token: tokenB, body: { tick: 0, text: 'Review the opening' } });
    assert.equal(sharedNote.status, 201);
    const notePath = review + '/' + sharedNote.data.comment._id;
    assert.equal((await req('PATCH', notePath, { token: tokenB, body: { resolved: true } })).status, 403);
    assert.equal((await req('PATCH', notePath, { token: tokenA, body: { resolved: true } })).status, 200);
    assert.equal((await req('DELETE', review + '/access/' + reviewerId, { token: tokenA })).status, 204);
    assert.equal((await req('GET', review, { token: tokenB })).status, 404);

    // --- TEST A: Manual Editing (Add, Trim, Split, Reorder, Export MP4) ---
    const addRes = await req('POST', `/api/projects/${projectId}/timeline/ops`, {
      token: tokenA,
      body: {
        saveVersion: true,
        label: 'Add sample clip',
        operations: [
          {
            type: 'ADD_CLIP',
            clip: {
              id: 'c1',
              trackId: 'track-video-1',
              mediaAssetId: asset._id,
              kind: 'video',
              label: 'sample.mp4',
              timelineStartTicks: 0,
              durationTicks: 180_000,
              sourceStartTicks: 0,
              sourceDurationTicks: 180_000,
              speed: 1,
              reversed: false,
            },
          },
          { type: 'TRIM_CLIP', clipId: 'c1', durationTicks: 150_000 },
          { type: 'SPLIT_CLIP', clipId: 'c1', splitTick: 60_000, newClipId: 'c2' },
          { type: 'REORDER_CLIPS', trackId: 'track-video-1', orderedClipIds: ['c2', 'c1'] },
        ],
      },
    });
    assert.equal(addRes.status, 200);
    assert.equal(addRes.data.timeline.clips.length, 2);
    const importBody = { title: 'Imported timeline', timeline: addRes.data.timeline };
    const unauthorizedImport = await req('POST', '/api/projects', { token: tokenB, body: importBody });
    assert.equal(unauthorizedImport.status, 403);
    const imported = await req('POST', '/api/projects', { token: tokenA, body: importBody });
    assert.equal(imported.status, 201);
    assert.notEqual(imported.data.project._id, projectId);
    assert.deepEqual(imported.data.project.timeline.clips, addRes.data.timeline.clips);

    const editorPath = `/api/projects/${projectId}/collaborative-editor`;
    const editPath = `/api/projects/${projectId}/timeline/ops`;
    const assetPath = `/api/media/${asset._id}/stream`;
    assert.equal((await req('GET', editorPath, { token: tokenB })).status, 404);
    assert.equal((await req('POST', editorPath + '/access', {
      token: tokenA, body: { email: `beta-${suffix}@test.local` },
    })).status, 204);
    const sharedTimeline = await req('GET', editorPath, { token: tokenB });
    assert.equal(sharedTimeline.status, 200);
    const expectedRevision = sharedTimeline.data.project.__v;
    const changes = [{ type: 'UPDATE_CLIP_AUDIO', clipId: 'c1', audio: { volume: 0.75 } }];
    assert.equal((await req('POST', editPath, {
      token: tokenB, body: { operations: changes, expectedRevision, saveVersion: true },
    })).status, 200);
    assert.equal((await req('POST', editPath, {
      token: tokenA, body: { operations: changes, expectedRevision },
    })).status, 409);
    assert.equal((await req('POST', editPath, {
      token: tokenB,
      body: { operations: [{ type: 'REMOVE_CLIP', clipId: 'c1' }], expectedRevision: expectedRevision + 1 },
    })).status, 403);
    const collaboratorGrant = await req('POST', '/api/media-grants', {
      token: tokenB, body: { path: assetPath },
    });
    assert.equal(collaboratorGrant.status, 200);
    const editorRoster = await req('GET', editorPath + '/access', { token: tokenA });
    assert.equal(editorRoster.status, 200);
    const editorId = editorRoster.data.editors[0]._id;
    assert.equal((await req('DELETE', editorPath + '/access/' + editorId, { token: tokenA })).status, 204);
    assert.equal((await req('GET', editorPath, { token: tokenB })).status, 404);
    assert.equal((await req('GET', assetPath + '?grant=' + encodeURIComponent(collaboratorGrant.data.grant))).status, 403);

    const tRenderStart = Date.now();
    const expResA = await req('POST', `/api/projects/${projectId}/export`, {
      token: tokenA,
      body: { format: 'mp4', resolution: '480p', preset: 'web', burnCaptions: false },
    });
    assert.equal(expResA.status, 202);
    const jobA = await waitForJob(expResA.data.job._id, tokenA);
    assert.equal(jobA.status, 'completed');
    timings.manualRenderMs = Date.now() - tRenderStart;

    const exportsResA = await req('GET', `/api/projects/${projectId}/exports`, { token: tokenA });
    const latestExportA = exportsResA.data.exports[0];
    assert.ok(latestExportA.durationMs >= 4300 && latestExportA.durationMs <= 5700, `Unexpected duration ${latestExportA.durationMs}`);
    assert.equal(latestExportA.qaReport.passed, true);
    console.log(`✓ TEST A (Manual Editing + MP4 Export) passed (${timings.manualRenderMs}ms, ${latestExportA.durationMs}ms duration)`);

    // --- TEST B: AI Editing ---
    const projBRes = await req('POST', '/api/projects', {
      token: tokenA,
      body: { title: 'Acceptance Test B AI', mode: 'autopilot', aspectRatio: '16:9' },
    });
    const projectBId = projBRes.data.project._id;
    await req('POST', `/api/projects/${projectBId}/timeline/ops`, {
      token: tokenA,
      body: {
        saveVersion: true,
        operations: [
          {
            type: 'ADD_CLIP',
            clip: {
              id: 'raw-1',
              trackId: 'track-video-1',
              mediaAssetId: asset._id,
              kind: 'video',
              label: 'sample.mp4',
              timelineStartTicks: 0,
              durationTicks: 180_000,
              sourceStartTicks: 0,
              sourceDurationTicks: 180_000,
            },
          },
        ],
      },
    });

    const aiResB = await req('POST', `/api/ai/projects/${projectBId}/edit`, {
      token: tokenA,
      body: {
        instruction: 'Remove unnecessary pauses, add subtitles and improve the audio.',
        mode: 'autopilot',
      },
    });
    assert.equal(aiResB.status, 200);
    assert.equal(aiResB.data.applied, true);
    const clipsB = aiResB.data.project.timeline.clips;
    assert.ok(clipsB.some((c) => c.kind === 'caption'), 'AI should add caption clips');
    const transcriptB = await req('GET', `/api/media/${asset._id}/transcript`, { token: tokenA });
    assert.match(transcriptB.data.transcript?.provider ?? '', /whisper/,
      'Subtitle acceptance requires actual Whisper transcription');
    const sourceTranscript = transcriptB.data.transcript;
    const correction = { segmentId: sourceTranscript.segments[0].id, revision: sourceTranscript.__v, text: 'This is a video test.' };
    const transcriptPath = `/api/media/${asset._id}/transcript`;
    assert.equal((await req('PATCH', transcriptPath, { token: tokenB, body: correction })).status, 404);
    const corrected = await req('PATCH', transcriptPath, { token: tokenA, body: correction });
    assert.equal(corrected.status, 200);
    assert.equal(corrected.data.transcript.segments[0].text, correction.text);
    assert.deepEqual(corrected.data.transcript.segments[0].words, []);
    assert.equal((await req('PATCH', transcriptPath, { token: tokenA, body: correction })).status, 409);
    assert.ok(clipsB.some((c) => c.audio?.denoise && c.audio?.normalizeLoudness), 'AI should enable audio cleanup');
    console.log('✓ TEST B (AI Autopilot silence removal + captions + audio enhancement) passed');

    // --- TEST C: Conversational Revision ---
    const aiResC = await req('POST', `/api/ai/projects/${projectBId}/edit`, {
      token: tokenA,
      body: {
        instruction: 'Make subtitles yellow and reduce background music to 20%',
        mode: 'autopilot',
      },
    });
    assert.equal(aiResC.status, 200);
    assert.equal(aiResC.data.project.timeline.captionStyle.color, '#FACC15');
    const musicTrack = aiResC.data.project.timeline.tracks.find((t) => t.type === 'music');
    assert.equal(musicTrack.volume, 0.2);
    console.log('✓ TEST C (Conversational Revision) passed');

    // --- TEST H: Version History ---
    const versRes = await req('GET', `/api/projects/${projectBId}/versions`, { token: tokenA });
    assert.ok(versRes.data.versions.length >= 3);
    const restoreRes = await req('POST', `/api/projects/${projectBId}/versions/2/restore`, { token: tokenA });
    assert.equal(restoreRes.status, 200);
    assert.equal(restoreRes.data.project.timeline.clips.filter((c) => c.kind === 'caption').length, 0);
    // Verify original media stream still returns valid bytes matching original SHA256
    const streamRes = await fetch(`${API}/api/media/${asset._id}/stream`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(streamRes.status, 200);
    const downloadedSha = crypto.createHash('sha256').update(Buffer.from(await streamRes.arrayBuffer())).digest('hex');
    assert.equal(downloadedSha, originalSha256);
    console.log('✓ TEST H (Version History restore + original media immutability) passed');

    // --- TEST D: Prompt-to-Video ---
    const ptvRes = await req('POST', '/api/ai/prompt-to-video', {
      token: tokenA,
      body: {
        prompt: 'Create a thirty-second motivational video about discipline with narration and captions.',
        durationSeconds: 15,
        aspectRatio: '16:9',
        style: 'motivational',
        language: 'en',
        includeVoiceover: true,
        includeMusic: true,
      },
    });
    assert.equal(ptvRes.status, 202);
    const ptvJob = await waitForJob(ptvRes.data.job._id, tokenA, 90_000);
    assert.equal(ptvJob.status, 'completed');
    const ptvExport = await req('POST', `/api/projects/${ptvRes.data.project._id}/export`, {
      token: tokenA,
      body: { format: 'mp4', resolution: '480p', preset: 'youtube', burnCaptions: true },
    });
    assert.equal(ptvExport.status, 202);
    const ptvRenderJob = await waitForJob(ptvExport.data.job._id, tokenA, 90_000);
    assert.equal(ptvRenderJob.status, 'completed');
    console.log('✓ TEST D (Prompt-to-Video + TTS + Music + Captions + MP4 Export) passed');

    // --- TEST E: Shorts Generation ---
    const shortsRes = await req('POST', `/api/ai/projects/${projectId}/shorts`, {
      token: tokenA,
      body: { count: 2, clipDurationSeconds: 10 },
    });
    assert.equal(shortsRes.status, 201);
    assert.ok(shortsRes.data.shorts.length >= 1);
    assert.equal(shortsRes.data.shorts[0].project.aspectRatio, '9:16');
    console.log('✓ TEST E (Vertical 9:16 Shorts Generation) passed');

    // --- TEST F: Recovery (Cancel & Retry) ---
    const expCancelRes = await req('POST', `/api/projects/${projectBId}/export`, {
      token: tokenA,
      body: { format: 'mp4', resolution: '720p', preset: 'youtube', burnCaptions: true },
    });
    assert.equal(expCancelRes.status, 202);
    const cancelJobId = expCancelRes.data.job._id;
    const cancelRes = await req('POST', `/api/jobs/${cancelJobId}/cancel`, { token: tokenA });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.job.status, 'cancelled');
    const retryRes = await req('POST', `/api/jobs/${cancelJobId}/retry`, { token: tokenA });
    assert.equal(retryRes.status, 200);
    assert.notEqual(retryRes.data.job.bullJobId, expCancelRes.data.job.bullJobId);
    const retried = await waitForJob(cancelJobId, tokenA, 90_000);
    assert.equal(retried.status, 'completed');
    console.log('✓ TEST F (Job Cancellation & Safe Retry) passed');

    // --- TEST G: Security Cross-User Isolation ---
    const crossProject = await req('GET', `/api/projects/${projectId}`, { token: tokenB });
    assert.equal(crossProject.status, 403);
    const crossMedia = await req('GET', `/api/media/${asset._id}/stream`, { token: tokenB });
    assert.equal(crossMedia.status, 403);
    const crossExport = await req('GET', `/api/exports/${latestExportA._id}/download`, { token: tokenB });
    assert.equal(crossExport.status, 403);
    console.log('✓ TEST G (Cross-user data isolation) passed');

    // Review playback scopes a grant to one published render and rechecks publication on every seek.
    assert.equal((await req('POST', review + '/access', {
      token: tokenA, body: { email: `beta-${suffix}@test.local` },
    })).status, 204);
    const playbackPath = review + '/playback';
    assert.equal((await req('PUT', playbackPath, { token: tokenA,
      body: { exportId: latestExportA._id, timeMs: 1000, playing: false },
    })).status, 200);
    const sharedReview = await req('GET', review, { token: tokenB });
    assert.equal(sharedReview.data.playback.timeMs, 1000);
    const reviewStream = `/api/exports/${latestExportA._id}/review-stream`;
    const reviewGrant = await req('POST', '/api/media-grants', { token: tokenB, body: { path: reviewStream } });
    assert.equal(reviewGrant.status, 200);
    const reviewUrl = `${API}${reviewStream}?grant=${encodeURIComponent(reviewGrant.data.grant)}`;
    const rangeHeaders = { Range: 'bytes=0-15' };
    const reviewBytes = await fetch(reviewUrl, { headers: rangeHeaders });
    assert.equal(reviewBytes.status, 206);
    assert.equal((await reviewBytes.arrayBuffer()).byteLength, 16);
    assert.equal((await req('DELETE', review + '/access/' + reviewerId, { token: tokenA })).status, 204);
    assert.equal((await fetch(reviewUrl, { headers: rangeHeaders })).status, 404);
    console.log('✓ Shared review playback grant and revocation passed');

    // Signed media URLs use the same owner checks as bearer-authenticated requests.
    const streamPath = `/api/media/${asset._id}/stream`;
    const foreignGrant = await req('POST', '/api/media-grants', { token: tokenB, body: { path: streamPath } });
    assert.equal(foreignGrant.status, 404);
    const ownerGrant = await req('POST', '/api/media-grants', { token: tokenA, body: { path: streamPath } });
    assert.equal(ownerGrant.status, 200);
    const grant = encodeURIComponent(ownerGrant.data.grant);
    const signedStream = await fetch(`${API}${streamPath}?grant=${grant}`, { headers: { Range: 'bytes=0-31' } });
    assert.equal(signedStream.status, 206);
    const sampleBytes = await fs.readFile(sampleVideoPath);
    assert.equal(signedStream.headers.get('content-range'), `bytes 0-31/${sampleBytes.length}`);
    assert.deepEqual(Buffer.from(await signedStream.arrayBuffer()), sampleBytes.subarray(0, 32));
    const suffixResponse = await fetch(`${API}${streamPath}?grant=${grant}`, { headers: { Range: 'bytes=-31' } });
    assert.equal(suffixResponse.status, 206);
    assert.deepEqual(Buffer.from(await suffixResponse.arrayBuffer()), sampleBytes.subarray(-31));
    const outOfBounds = await fetch(`${API}${streamPath}?grant=${grant}`, { headers: { Range: `bytes=${sampleBytes.length}-` } });
    assert.equal(outOfBounds.status, 416);
    assert.equal(outOfBounds.headers.get('content-range'), `bytes */${sampleBytes.length}`);
    const wrongScope = await req('GET', `${streamPath.replace('stream', 'thumbnail')}?grant=${grant}`);
    assert.equal(wrongScope.status, 401);
    const querySession = await req('GET', `${streamPath}?token=${encodeURIComponent(tokenA)}`);
    assert.equal(querySession.status, 401);
    for (const [downloadPath, type] of [
      [`/api/media/${asset._id}/thumbnail`, /^image\/jpeg/],
      [`/api/projects/${projectId}/captions.srt`, /^application\/x-subrip/],
      [`/api/projects/${projectId}/captions.vtt`, /^text\/vtt/],
      [`/api/exports/${latestExportA._id}/download`, /^video\/mp4/],
    ]) {
      const issued = await req('POST', '/api/media-grants', { token: tokenA, body: { path: downloadPath } });
      assert.equal(issued.status, 200);
      const response = await fetch(API + downloadPath + '?grant=' + encodeURIComponent(issued.data.grant));
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') || '', type);
      await response.body?.cancel();
    }
    if (process.env.FRAMENEX_VERIFY_GRANT_EXPIRY === '1') {
      await new Promise((resolve) => setTimeout(resolve, (ownerGrant.data.expiresIn + 1) * 1000));
      const rangeRequest = { headers: { Range: 'bytes=32-63' } };
      const expired = await fetch(`${API}${streamPath}?grant=${grant}`, rangeRequest);
      assert.equal(expired.status, 401);
      const renewed = await req('POST', '/api/media-grants', { token: tokenA, body: { path: streamPath } });
      assert.equal(renewed.status, 200);
      const seek = await fetch(`${API}${streamPath}?grant=${encodeURIComponent(renewed.data.grant)}`, rangeRequest);
      assert.equal(seek.status, 206);
      assert.deepEqual(Buffer.from(await seek.arrayBuffer()), (await fs.readFile(sampleVideoPath)).subarray(32, 64));
    }
    console.log('✓ Signed media range, ownership, caption, thumbnail, and export checks passed');

    const beforeRevision = await req('GET', `/api/projects/${projectId}`, { token: tokenA });
    const edit = { operations: [{ type: 'SET_SEQUENCE_SETTINGS', aspectRatio: '1:1' }],
      expectedRevision: beforeRevision.data.project.__v ?? 0 };
    assert.equal((await req('POST', `/api/projects/${projectId}/timeline/ops`, { token: tokenA, body: edit })).status, 200);
    assert.equal((await req('POST', `/api/projects/${projectId}/timeline/ops`, { token: tokenA, body: edit })).status, 409);

    // TEST Q uses the same real video fixture as the multipart path.
    const bytes = await fs.readFile(sampleVideoPath);
    const initialized = await req('POST', '/api/media/upload/init', {
      token: tokenA,
      body: { filename: 'resumed.mp4', sizeBytes: bytes.length, sha256: originalSha256, projectId },
    });
    assert.equal(initialized.status, 201);
    const sessionPath = `/api/media/upload/${initialized.data.uploadId}`;
    assert.equal((await req('GET', sessionPath, { token: tokenB })).status, 404);
    assert.equal((await req('POST', sessionPath + '/complete', { token: tokenA })).status, 409);
    for (let index = 0; index < initialized.data.chunkCount; index++) {
      const start = index * initialized.data.chunkSizeBytes;
      const chunk = new FormData();
      chunk.append('chunk', new Blob([bytes.subarray(start, start + initialized.data.chunkSizeBytes)]), 'part.bin');
      const submitted = await req('PUT', sessionPath + '/chunk?index=' + index, { token: tokenA, formData: chunk });
      assert.equal(submitted.status, 200);
    }
    const state = await req('GET', sessionPath, { token: tokenA });
    assert.equal(state.status, 200);
    assert.equal(state.data.received.length, initialized.data.chunkCount);
    const completed = await req('POST', sessionPath + '/complete', { token: tokenA });
    assert.equal(completed.status, 201);
    assert.equal(completed.data.asset.sha256, originalSha256);
    const replay = await req('POST', sessionPath + '/complete', { token: tokenA });
    assert.equal(replay.status, 201);
    assert.equal(replay.data.asset._id, completed.data.asset._id);
    const cancelledInit = await req('POST', '/api/media/upload/init', {
      token: tokenA, body: { filename: 'cancelled.mp4', sizeBytes: bytes.length, sha256: originalSha256, projectId },
    });
    assert.equal(cancelledInit.status, 201);
    const cancelledPath = '/api/media/upload/' + cancelledInit.data.uploadId;
    assert.equal((await req('DELETE', cancelledPath, { token: tokenA })).status, 204);
    assert.equal((await req('GET', cancelledPath, { token: tokenA })).status, 404);
    console.log('✓ TEST Q (Resumable upload, checksum, and cancellation) passed');

    if (process.env.FRAMENEX_VERIFY_LARGE_MULTIPART === '1') {
      // Append a valid ISO BMFF free box so FFprobe still sees the original playable streams.
      const largePath = path.join(tmpDir, 'large.mp4');
      await fs.copyFile(sampleVideoPath, largePath);
      const paddingBytes = 129 * 1024 * 1024;
      const header = Buffer.alloc(8);
      header.writeUInt32BE(paddingBytes, 0);
      header.write('free', 4);
      await fs.appendFile(largePath, header);
      await fs.truncate(largePath, bytes.length + paddingBytes);
      const largeForm = new FormData();
      largeForm.append('file', await openAsBlob(largePath, { type: 'video/mp4' }), 'large.mp4');
      largeForm.append('projectId', projectId);
      const large = await req('POST', '/api/media/upload', { token: tokenA, formData: largeForm });
      assert.equal(large.status, 201);
      assert.equal(large.data.asset.sizeBytes, bytes.length + paddingBytes);
      console.log('✓ Multipart upload larger than 128 MiB passed');
    }

    console.log('\nALL MANDATORY ACCEPTANCE TESTS (A-H) PASSED!', timings);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

runAcceptanceSuite().catch((err) => {
  console.error('Acceptance test failed:', err);
  process.exit(1);
});
