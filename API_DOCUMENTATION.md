# FrameNex AI — API Documentation

Base URL (local): `http://localhost:4000`
OpenAPI 3.1 JSON schema: `GET /api/docs.json`
Interactive HTML view: `GET /api/docs`

## Authentication
Protected HTTP routes accept `Authorization: Bearer <jwt>`. Socket.IO clients pass the session token in the handshake `auth` object.

To authorize a browser media element or download, use authenticated `POST /api/media-grants` with `{ "path": "/api/media/<id>/stream" }`. The path may also address a thumbnail, an export download, or a project's SRT/VTT download. Append `?grant=<grant>` to the same path. The grant expires after 600 seconds. Media requests still check the account and the resource owner.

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
- `POST /api/media/upload/init` accepts `filename`, `sizeBytes`, the hex SHA-256 `sha256`, and optional `projectId`. The response includes `uploadId`, `chunkSizeBytes`, `chunkCount`, and `expiresAt`.
- `PUT /api/media/upload/:uploadId/chunk?index=<index>` accepts one multipart `chunk`. Indexes start at zero. Chunks must match the declared size, and resending identical bytes is safe.
- `GET /api/media/upload/:uploadId` returns received indexes and completion state. `DELETE /api/media/upload/:uploadId` removes the upload session.
- `POST /api/media/upload/:uploadId/complete` validates size, checksum, media type, ownership, and quota. A completion replay with a retained receipt returns the same asset.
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

## Background editing and footage search

- Set `background: true` on `POST /api/ai/projects/:id/edit` to receive HTTP 202 and a job. Poll `GET /api/jobs/:jobId` for stage, progress, selected plan, actual provider, fallback reason and application state. The job cancellation endpoint also applies. Background planning uses already-analyzed assets. The original synchronous API remains available.
- `GET /api/ai/projects/:id/footage-search?q=<terms>` ranks saved Whisper transcript segments by matched terms. It returns media IDs, filenames, source times, and scene cuts within each hit. Results cover up to 40 project assets and 500 segments per asset.
