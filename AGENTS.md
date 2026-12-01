# AGENTS.md — FrameNex AI Coding Agent Guidelines

## Project Overview
FrameNex AI is a production-oriented, AI-native video creation and editing SaaS monorepo located at `/Users/arjunsinghrajawat/Desktop/framenex-ai`.

## Workspace Boundaries
- **Strictly stay within `/Users/arjunsinghrajawat/Desktop/framenex-ai`**. Never inspect, edit, or delete files in other projects on the machine (such as `PrepNexx`).
- **Original Media Immutability**: Never overwrite or mutate original uploaded files inside `storage/originals/` (or S3 `originals/`). All editing is non-destructive via `@framenex/timeline-engine`.
- **No Shell Execution from AI**: LLM tool calls must NEVER pass raw strings to shell commands or spawn shells. All FFmpeg commands run through `@framenex/media-engine` using `execFile` / `spawn` with `shell: false` and strictly typed argument arrays.
- **No Fake Functionality**: Never return mocked/fake AI edits, simulated progress bars, or placeholder successful exports. Every status, progress bar, and export file must reflect real backend/worker state.

## Architecture Boundaries
- `packages/shared`: Zod schemas, API contracts, error classes, RBAC roles, tick constants (`TICKS_PER_SECOND = 30000`). Zero runtime Node/DOM-specific side effects.
- `packages/timeline-engine`: Pure TypeScript non-destructive timeline model, operation validator, inverse-op generator (undo/redo), and deterministic replay. Must stay isomorphic (runs in both browser and worker/API).
- `packages/media-engine`: Safe FFmpeg/FFprobe wrapper, Apple Silicon `h264_videotoolbox` auto-detection with `libx264` fallback, silence/scene detection, waveform/thumbnail generation, timeline-to-FFmpeg `filter_complex` compiler, and post-render QA checks.
- `packages/ai-engine`: Provider-independent LLM/STT/TTS/Stock adapters (`Groq`, `OpenAI`, `Ollama`, `ElevenLabs`, `macOS say`, `Pexels`, deterministic rule fallback), AI Director, specialist modules, and strict schema validation for tool calls.
- `apps/api`: Express + TypeScript REST API, Socket.IO gateway, JWT/Clerk auth, tenant isolation middleware, BullMQ queue producers, OpenAPI docs (`/api/docs`). Never run heavy FFmpeg transcodes inside `apps/api`.
- `apps/worker`: BullMQ workers (`media-ingest`, `media-analyze`, `ai-tasks`, `render-export`) with bounded concurrency (`WORKER_CONCURRENCY=2` default), temp directory cleanup, and graceful SIGINT/SIGTERM shutdown.
- `apps/web`: Next.js App Router + React + TypeScript + Tailwind CSS + Zustand + TanStack Query.

## Development Commands
- Install dependencies: `npm install`
- Build all packages: `npm run build`
- Run dev servers (API + Worker + Web): `npm run dev`
- Typecheck all workspaces: `npm run typecheck`
- Run test suite: `npm test`

## Security Rules
1. Never commit `.env`, API keys, JWT secrets, or user media to Git.
2. Always enforce `workspaceId` / `ownerId` checks on every project, media, timeline, job, and export route.
3. Validate uploaded files using magic bytes AND `ffprobe`, not file extension or MIME header alone.
4. Sanitize path segments and validate resolved paths remain inside `LOCAL_STORAGE_PATH`.
5. Delimit transcripts, filenames, and user-provided documents as untrusted data inside AI prompts.
6. Keep `FEATURE_MATRIX.md`, `PROJECT_STATUS.md`, and `CODEX_HANDOFF.md` strictly accurate—never mark untested features as verified.
