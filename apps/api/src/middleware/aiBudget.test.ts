import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Response } from 'express';
import { AIRequestBudgetModel } from '../db/models.js';
import { consumeAIRequest } from './aiBudget.js';
import type { AuthedRequest } from './auth.js';

const request = { user: { id: '1123456789abcdef01234567' } } as AuthedRequest;

test('AI quota fails closed when persistence is unavailable', async (t) => {
  const unavailable = new Error('Database unavailable');
  t.mock.method(AIRequestBudgetModel, 'updateOne', async () => { throw unavailable; });
  const forwarded: unknown[] = [];
  await consumeAIRequest(request, {} as Response, (error?: unknown) => forwarded.push(error));
  assert.deepEqual(forwarded, [unavailable]);
});

test('AI quota tolerates a concurrent bucket insert and rejects exhausted usage', async (t) => {
  let calls = 0;
  t.mock.method(AIRequestBudgetModel, 'updateOne', async () => {
    if (++calls === 1) throw Object.assign(new Error('Duplicate bucket'), { code: 11000 });
    return { modifiedCount: 0 };
  });
  let status: number | undefined;
  let retry: number | undefined;
  let body: unknown;
  const response = {
    setHeader(name: string, value: number) { if (name === 'Retry-After') retry = value; },
    status(code: number) { status = code; return this; },
    json(value: unknown) { body = value; },
  } as unknown as Response;
  await consumeAIRequest(request, response, () => assert.fail('Exhausted request reached the handler'));
  assert.equal(calls, 2);
  assert.equal(status, 429);
  assert.ok(retry && retry > 0 && retry <= 86_400);
  assert.equal((body as { error: string }).error, 'Daily AI request budget exhausted');
});
