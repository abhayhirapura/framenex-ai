# FrameNex AI — Security & Privacy Architecture

## December 2026 hardening

Production requires a randomly generated JWT signing secret of at least 32 bytes. Chunk completion validates the target project owner, and reviewed AI plans fetch transcripts only for owned assets. Media URLs now use resource-scoped grants that expire in ten minutes. Live tenant checks remain pending. See [AUDIT_REPORT.md](AUDIT_REPORT.md).

## 1. Authentication & Tenant Isolation
- Passwords hashed using Node's native `crypto.scrypt` with per-user 16-byte random salt and constant-time `crypto.timingSafeEqual` verification.
- JWT access tokens signed with `HS256` using `JWT_SECRET`, validated on every protected HTTP route and Socket.IO handshake.
- Optional Clerk verification when `CLERK_SECRET_KEY` is configured.
- Every resource query (`Project`, `MediaAsset`, `ProcessingJob`, `RenderOutput`, `AIConversation`, `TimelineVersion`, `BrandKit`) enforces `ownerId === req.user.id` (or verified workspace membership role). Cross-tenant IDOR attempts return `403`/`404`.
- Admin routes (`/api/admin/*`) enforce `req.user.role === 'admin'` server-side.

## 2. File Upload & Storage Safety
- Allowed media types validated via **magic-byte signatures** (MP4/MOV `ftyp`, WebM/MKV `1A45DFA3`, WAV `RIFF`, MP3 `ID3`/sync, PNG/JPEG/WebP) AND verified via `ffprobe` during ingestion.
- Filenames never directly form filesystem paths. Storage keys use validated UUIDv4 identifiers (`originals/<userId>/<uuid>.<ext>`).
- `LocalStorageAdapter` canonicalizes paths with `path.resolve` and asserts the resolved path starts with `path.resolve(LOCAL_STORAGE_PATH) + path.sep` to prevent path traversal (`../`).
- Uploaded media files remain private by default; downloads require authenticated ownership or short-lived HMAC-signed URLs.

## 3. Safe Media Processing (FFmpeg / FFprobe)
- All FFmpeg and FFprobe calls execute via `child_process.spawn` / `execFile` with `shell: false` and explicit argument arrays.
- Text overlays and subtitles are written to validated `.srt`/`.ass` files or strictly escaped before passing to `drawtext`/`subtitles` filters.
- Per-job timeouts, bounded worker concurrency, and guaranteed `finally` temp-directory cleanup prevent resource exhaustion.

## 4. AI Prompt Injection & Tool Validation
- User transcripts, filenames, and metadata are wrapped in explicit untrusted-data markers when passed to LLMs.
- LLMs may only emit structured tool calls validated against strict Zod schemas (`@framenex/shared` + `@framenex/timeline-engine`).
- Every AI operation is validated against project ownership, media ownership, valid timeline tick boundaries, and resource quotas before execution.
- LLMs never have shell access, filesystem write access, or arbitrary network fetch capabilities.

## 5. API Hardening
- `helmet` security headers (configured appropriately for media streaming), strict `CORS_ORIGIN`, `express-rate-limit` on auth and AI/render endpoints, Zod request validation on all endpoints, and structured logging that redacts `authorization`, `cookie`, `password`, and API keys.
