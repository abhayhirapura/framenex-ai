import { Router } from 'express';

export const docsRouter = Router();

const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'FrameNex AI REST API',
    version: '0.1.0',
    description: 'Autonomous AI Video Production Platform API',
  },
  paths: {
    '/health': { get: { summary: 'Health & runtime capability check' } },
    '/api/auth/register': { post: { summary: 'Register user account' } },
    '/api/auth/login': { post: { summary: 'Sign in and receive JWT' } },
    '/api/auth/me': { get: { summary: 'Get authenticated profile & workspaces' } },
    '/api/auth/onboarding': { put: { summary: 'Save or skip beginner onboarding preferences' } },
    '/api/projects': {
      get: { summary: 'List owned projects' },
      post: { summary: 'Create new project' },
    },
    '/api/projects/{id}/timeline/ops': { post: { summary: 'Apply validated non-destructive timeline operations' } },
    '/api/projects/{id}/versions': { get: { summary: 'List AI Time Machine timeline versions' } },
    '/api/projects/{id}/versions/{versionNumber}/restore': { post: { summary: 'Restore previous timeline version' } },
    '/api/media/upload': { post: { summary: 'Upload and probe media file (magic-byte + FFprobe checked)' } },
    '/api/media/{id}/stream': { get: { summary: 'Range-capable authenticated media stream' } },
    '/api/ai/projects/{id}/edit': { post: { summary: 'Run AI Autopilot or conversational edit instruction' } },
    '/api/ai/prompt-to-video': { post: { summary: 'Generate video timeline from text prompt' } },
    '/api/ai/projects/{id}/shorts': { post: { summary: 'Extract vertical 9:16 shorts from project' } },
    '/api/projects/{id}/export': { post: { summary: 'Enqueue real FFmpeg export render' } },
    '/api/jobs/{jobId}/cancel': { post: { summary: 'Cancel running or queued job' } },
    '/api/jobs/{jobId}/retry': { post: { summary: 'Retry failed or cancelled job' } },
    '/api/admin/overview': { get: { summary: 'Protected admin monitoring & queue stats' } },
  },
};

docsRouter.get('/docs.json', (_req, res) => {
  res.json(openApiSpec);
});

docsRouter.get('/docs', (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html><head><title>FrameNex AI API Docs</title>
<style>body{font-family:system-ui,sans-serif;background:#09090b;color:#f4f4f5;max-width:860px;margin:2rem auto;padding:0 1rem}pre{background:#18181b;padding:1rem;border-radius:8px;overflow:auto}</style>
</head><body>
<h1>FrameNex AI — OpenAPI 3.1 Specification</h1>
<p>Machine-readable schema: <a href="/api/docs.json" style="color:#818cf8">/api/docs.json</a></p>
<pre>${JSON.stringify(openApiSpec, null, 2)}</pre>
</body></html>`);
});
