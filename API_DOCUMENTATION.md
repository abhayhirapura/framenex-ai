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

Footage search hits include source asset metadata for excerpt insertion. Analysis queues at most 24 owned audio/video clips in the project workspace and reuses existing queued or active analysis jobs. Shorts selection metadata includes the source start, duration, ranking score, and whether the candidate starts near speech or a scene cut.

Footage search can return `method: local_embeddings` when a local embedding model is available. It also returns recorded frame measurements near hits. Set `insights=1` to include repeat groups, a preference when one repeat has fewer detected filler terms, and timestamped filler candidates when genuine word timing exists. The API does not apply these suggestions. Shorts accepts an optional `topic` and returns `clipId` and `mediaAssetId` for each selected source range.

Visual footage search uses `mode=visual` on the existing footage-search route and returns excerpts surrounding indexed frames. Preview reviewed plans with `POST /api/ai/projects/:id/preview-plan`, using the same body as apply-plan. Eligible AI versions expose `aiUndoTool` and `aiAppliedRevision`. Undo the last AI action with `POST /api/projects/:id/versions/:versionNumber/undo-ai-action` and `expectedRevision`. Prompt-to-Video accepts optional `useStockFootage` and returns storyboard and credit information in the completed job result.

Timeline operations now accept UPSERT_POSITION_KEYFRAME and REMOVE_POSITION_KEYFRAME. Position values use timeline pixels and offsets use clip-local ticks. Supported axes are x and y.

Timeline operations accept `UPSERT_OPACITY_KEYFRAME`, `REMOVE_VISUAL_KEYFRAME`, `SET_CHROMA_KEY`, `APPLY_STEPPED_SPEED_RAMP`, and `SWITCH_CAMERA_ANGLE`. For a source-time motion path, POST `/api/ai/projects/:id/motion-track` with clip ID, revision, clip-local offset ticks, normalized source coordinates, and duration in milliseconds. Use the owner-scoped jobs endpoint for results.

Motion jobs return source dimensions for ATTACH_MOTION_PATH. The operation converts source-time normalized movement into overlay position keyframes, preserving the overlay’s starting placement.

Timeline operations support UPSERT_VOLUME_KEYFRAME and REMOVE_VOLUME_KEYFRAME. The AI edit tool cut_clip_range accepts a clip ID and absolute start/end milliseconds. POST /api/ai/projects/:id/thumbnail queues a revision-bound thumbnail job. Request fields include clipId, offsetTicks, expectedRevision, and optional title, color, template, and format. The job returns the generated asset ID and filename.

### Project editing workflow

- `GET /api/projects/:id/workflow` returns the saved workflow or null.
- `PUT /api/projects/:id/workflow` validates and saves the workflow for the authenticated project owner. Preview and application use the existing plan endpoints.

### AI request budget

`GET /api/ai/budget` returns the authenticated account’s daily request limit, usage, remaining requests, and UTC reset time. AI POST attempts beyond the limit receive HTTP 429 with a Retry-After header. Configure the per-account limit with `AI_DAILY_REQUEST_LIMIT`.

### Avatar Studio and collaborative editing

- `GET /api/ai/avatar/profiles` lists configured profiles available to the requesting account without returning the provider's avatar or voice IDs.
- `POST /api/ai/projects/:id/avatar` queues consent-gated generation for the authenticated project owner.
- `GET /api/projects/:id/collaborative-editor` returns the current project timeline to an owner or invited editor.
- Owners manage editors with `GET` and `POST /api/projects/:id/collaborative-editor/access` and `DELETE /api/projects/:id/collaborative-editor/access/:editorId`.
- Shared editors apply permitted clip operations through the timeline endpoint with a required expected revision. Stale edits receive HTTP 409. Media access is limited to assets referenced by a currently shared project.
- `POST /api/ai/projects/:id/multicam-sync` queues comparison of two angle audio tracks and returns a revision-bound positioning suggestion through the job API.

### Source transcript corrections

`GET /api/media/:id/transcript` returns the saved transcript and its revision. The asset owner can send `PATCH /api/media/:id/transcript` with `segmentId`, `revision`, and replacement `text`. A stale edit returns HTTP 409. Replacing text clears obsolete word timing for that cue. The editor can export the saved cues as SRT.

Export requests support `ass` (styled subtitles), `otio` (media cut lists), and optional `clipId` to render an isolated clip from the pinned snapshot. OTIO outputs use relative relink names and contain no storage credentials. See the continuation checkpoint for current format limitations.
