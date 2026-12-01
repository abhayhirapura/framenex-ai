# FrameNex AI — API Documentation

Base URL (local): `http://localhost:4000`
OpenAPI 3.1 JSON schema: `GET /api/docs.json`
Interactive HTML view: `GET /api/docs`

## Authentication
All protected routes require `Authorization: Bearer <jwt>` (media streams & caption/export downloads also accept `?token=<jwt>` for `<video>`/`<img>`/`<a>` tags).

- `POST /api/auth/register` — Create user + default workspace (first user receives `admin` role).
- `POST /api/auth/login` — Authenticate and receive JWT.
- `GET /api/auth/me` — Fetch profile, onboarding, AI memory, storage usage, and workspaces.
- `PUT /api/auth/onboarding` — Save or skip beginner onboarding preferences.
- `PUT /api/auth/preferences` — Update name and Personal AI Editor Memory.
- `DELETE /api/auth/account` — Delete account and all owned media/projects.

## Projects & Timeline
- `GET /api/projects?q=&folder=&trashed=` — List owned projects.
- `POST /api/projects` — Create project with default non-destructive sequence.
- `GET /api/projects/:id`, `PATCH /api/projects/:id`, `DELETE /api/projects/:id`
- `POST /api/projects/:id/duplicate`, `POST /api/projects/:id/trash`, `POST /api/projects/:id/restore`
- `POST /api/projects/:id/timeline/ops` — Validate and apply `TimelineOperation[]`, optionally saving a `TimelineVersion`.
- `GET /api/projects/:id/versions` — List AI Time Machine snapshots.
- `POST /api/projects/:id/versions/:versionNumber/restore` — Restore timeline snapshot non-destructively.
- `GET /api/projects/:id/captions.srt`, `GET /api/projects/:id/captions.vtt` — Download subtitle files.
- `GET /api/projects/brand-kits`, `POST /api/projects/brand-kits` — Manage brand kits.

## Media Library
- `GET /api/media` — List owned media assets.
- `POST /api/media/upload` — Multipart upload (validated by magic bytes + FFprobe, queued for thumbnail/waveform/proxy).
- `POST /api/media/upload/init`, `PUT /api/media/upload/:uploadId/chunk`, `POST /api/media/upload/:uploadId/complete` — Resumable chunked uploads.
- `GET /api/media/:id/stream?quality=original|proxy` — HTTP Range-capable authenticated media streaming.
- `GET /api/media/:id/thumbnail` — Serve JPEG thumbnail.
- `DELETE /api/media/:id` — Delete asset & decrement storage usage.

## AI Autopilot, Prompt-to-Video & Shorts
- `GET /api/ai/providers` — Inspect active LLM/STT/TTS/Stock/Generative provider readiness.
- `POST /api/ai/projects/:id/analyze` — Run FFmpeg silence/scene detection & STT transcription.
- `POST /api/ai/projects/:id/edit` — Run conversational/autopilot instruction (`suggest | review | autopilot`).
- `POST /api/ai/projects/:id/apply-plan` — Apply a reviewed `AIEditPlan`.
- `POST /api/ai/prompt-to-video` — Create project & enqueue script + TTS narration + music + captions assembly.
- `POST /api/ai/projects/:id/shorts` — Extract multiple editable 9:16 vertical short projects.

## Jobs, Rendering & Admin
- `POST /api/projects/:id/export` — Enqueue FFmpeg export (`mp4`, `webm`, `mp3`, `wav`, `gif`, `srt`, `vtt`, `json`).
- `GET /api/projects/:id/exports` — List completed renders and QA audit reports.
- `GET /api/exports/:exportId/download` — Download rendered artifact.
- `GET /api/jobs/:jobId`, `POST /api/jobs/:jobId/cancel`, `POST /api/jobs/:jobId/retry`
- `GET /api/admin/overview`, `GET /api/admin/audit-logs`, `GET /api/admin/users` (Admin only).
