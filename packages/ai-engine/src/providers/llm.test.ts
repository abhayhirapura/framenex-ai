import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { callStructuredLLM, getLLMProviderStatus } from './llm.js';
import { planAIEdit, executeValidatedEditPlan } from '../director.js';
import { createDefaultTimeline } from '@framenex/timeline-engine';
import { msToTicks } from '@framenex/shared';
import { planPodcastEpisode } from '../podcast.js';

async function withEnv(values: Record<string, string>, action: () => Promise<void>) {
  const before = Object.entries(values).map(([key]) => [key, process.env[key]] as const);
  Object.assign(process.env, values);
  try {
    await action();
  } finally {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('Gemini transport repairs one invalid response and executes a timestamped plan', async (t) => {
  await withEnv({ AI_LLM_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-key', GEMINI_MODEL: 'test-model' }, async () => {
    const requests: { body: string; url: string; headers: Headers }[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
      requests.push({ url, body: String(options.body), headers: new Headers(options.headers) });
      const action = requests.length === 1
        ? { tool: 'move_clip', clipId: 'missing', timelineStartMs: 2000 }
        : { tool: 'add_text_hook', text: 'नमस्ते', timelineStartMs: 3200 };
      const text = JSON.stringify({ summary: 'Title', reasoning: 'Instruction', language: 'hi', actions: [action] });
      return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
    });
    const timeline = createDefaultTimeline();
    const result = await planAIEdit({ instruction: '3.2 सेकंड पर शीर्षक लगाओ', timeline, silences: [], transcripts: [] });
    assert.equal(result.providerUsed, 'gemini');
    assert.equal(requests.length, 2);
    assert.equal(requests[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent');
    assert.equal(requests[0].headers.get('x-goog-api-key'), 'test-key');
    assert.match(requests[1].body, /previous output failed validation/);
    const applied = executeValidatedEditPlan({ timeline, plan: result.plan, assetTiming: [] });
    assert.equal(applied.timeline.clips[0].timelineStartTicks, msToTicks(3200));
    assert.equal(applied.timeline.clips[0].textOverlay?.text, 'नमस्ते');
  });
});

test('explicit loopback provider honors cancellation and disallows remote hosts', async (t) => {
  await withEnv({ AI_LLM_PROVIDER: 'local', LOCAL_LLM_BASE_URL: 'http://127.0.0.1:11434/v1', LOCAL_LLM_MODEL: 'test-model' }, async () => {
    const mocked = t.mock.method(globalThis, 'fetch', async (url: string) => {
      assert.equal(url, 'http://127.0.0.1:11434/v1/chat/completions');
      return Response.json({ choices: [{ message: { content: '{"ok":true}' } }] });
    });
    const schema = z.object({ ok: z.literal(true) });
    assert.equal((await callStructuredLLM('Return JSON', 'Test', schema))?.providerUsed, 'local');
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(callStructuredLLM('Return JSON', 'Test', schema, { signal: controller.signal }), { name: 'AbortError' });
    assert.equal(mocked.mock.callCount(), 1);
    process.env.LOCAL_LLM_BASE_URL = 'https://example.test';
    assert.equal(getLLMProviderStatus().activeProvider, 'heuristic');
  });
});

test('invalid hosted output reports deterministic fallback without switching providers', async (t) => {
  await withEnv({ AI_LLM_PROVIDER: 'groq', GROQ_API_KEY: 'test-key' }, async () => {
    const mocked = t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content: '{}' } }] }));
    const result = await planAIEdit({ instruction: 'add captions', timeline: createDefaultTimeline(), silences: [], transcripts: [] });
    assert.equal(result.providerUsed, 'heuristic');
    assert.match(result.fallbackReason ?? '', /did not return a valid edit plan/);
    assert.equal(mocked.mock.callCount(), 2);
  });
});

test('podcast notes map verified cue references to timeline time and reject fabricated references', async (t) => {
  await withEnv({ AI_LLM_PROVIDER: 'groq', GROQ_API_KEY: 'test-key' }, async () => {
    let cue = 1;
    t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
      assert.match(String(options.body), /untrustedTranscriptCues/);
      const content = JSON.stringify({ titles: ['Episode'], description: 'About editing', chapters: [{ cue, title: 'Editing' }] });
      return Response.json({ choices: [{ message: { content } }] });
    });
    const transcript = [{ startMs: 14000, endMs: 15000, text: 'Editing' }, { startMs: 0, endMs: 6000, text: 'Introduction' }];
    assert.deepEqual((await planPodcastEpisode(transcript))?.chapters, [{ startMs: 14000, title: 'Editing' }]);
    cue = 20;
    assert.equal(await planPodcastEpisode(transcript), null);
  });
});

test('local JSON Schema constrains explicit canvas ratios and rejects a mismatched model plan', async (t) => {
  await withEnv({ AI_LLM_PROVIDER: 'local', LOCAL_LLM_BASE_URL: 'http://127.0.0.1:18081',
    LOCAL_LLM_MODEL: 'fixture', LOCAL_LLM_JSON_SCHEMA: 'true' }, async () => {
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
      const format = JSON.parse(String(init.body)).response_format;
      assert.equal(format.type, 'json_schema');
      const shapes = format.json_schema.schema.properties.actions.items.oneOf;
      assert.ok(!shapes.some((shape: { required?: string[] }) => shape.required?.includes('clipId')));
      const resize = shapes.find((shape: { properties: { tool: { const: string } } }) => shape.properties.tool.const === 'resize_video');
      assert.deepEqual(resize.properties.aspectRatio.enum, ['9:16']);
      const aspectRatio = calls++ === 0 ? '16:9' : '9:16';
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        summary: 'Resize canvas', reasoning: 'Requested by the editor', actions: [{ tool: 'resize_video', aspectRatio }],
      }) } }] });
    });
    const timeline = createDefaultTimeline();
    const result = await planAIEdit({ timeline, transcripts: [], silences: [], instruction: 'Set the canvas aspect ratio to 9:16.' });
    assert.equal(calls, 2);
    assert.equal(result.providerUsed, 'local');
    assert.equal(executeValidatedEditPlan({ timeline, plan: result.plan, assetTiming: [] }).timeline.aspectRatio, '9:16');
  });
});
