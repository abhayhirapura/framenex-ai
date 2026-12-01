# FrameNex AI — Codex / Agent Handoff

## December 1, 2026 independent milestone

Phase 0 baseline recorded in [AUDIT_REPORT.md](AUDIT_REPORT.md). All 41 features are tracked in [REQUIREMENTS_TRACEABILITY.md](REQUIREMENTS_TRACEABILITY.md). Phase 1 is in progress.

The working tree exposes the required storage adapter to Git and adds a production JWT configuration guard, owner checks in chunked completion and reviewed-plan transcript lookup, and byte-range validation. There are no database migrations or new dependencies.

Direct baseline build passed for all seven workspaces. Post-change API and worker compilation passed. Ten tests passed, including the real render and two new JWT configuration tests. The acceptance run was blocked at the initial API fetch by localhost EPERM. Live media authorization and browser behavior remain unverified.

The earlier audit and hardening pass was checkpointed locally at `13b6a02` on `upgrade/framenex-v2`. See [PROJECT_STATUS.md](PROJECT_STATUS.md) for the follow-up.

## 1. Project Overview
FrameNex AI is a production-oriented, AI-native video creation and non-destructive editing SaaS platform built inside `/Users/arjunsinghrajawat/Desktop/framenex-ai`.

## 2. Current Architecture
- `packages/shared`: Zod schemas, integer tick math (`TICKS_PER_SECOND = 30000`), export dimensions, color presets.
- `packages/timeline-engine`: Pure isomorphic non-destructive timeline engine, operation validator, ripple silence removal, SRT/VTT exporters.
- `packages/media-engine`: Safe `spawn`/`execFile` FFmpeg/FFprobe wrapper, magic-byte inspection, thumbnails, waveforms, 540p proxies, `silencedetect`, `renderTimeline` (`h264_videotoolbox` with `libx264` fallback), ASS subtitle burn-in, and deterministic QA auditing.
- `packages/ai-engine`: Provider-independent LLM (`Groq`, `OpenAI`, deterministic multilingual English/Hindi/Hinglish planner), STT (`Groq Whisper`, `OpenAI Whisper`, local `whisper`, speech-activity fallback), TTS (`ElevenLabs`, `OpenAI`, macOS `say`), AI Director, and Prompt-to-Video storyboard planner.
- `apps/api`: Express REST API + Socket.IO gateway + Mongoose models + LocalStorageAdapter + BullMQ queue producers + OpenAPI docs (`/api/docs`).
- `apps/worker`: BullMQ workers (`media-ingest`, `media-analyze`, `ai-tasks`, `render-export`) with cancellation via Redis PubSub and temp directory cleanup.
- `apps/web`: Next.js App Router studio UI (Landing, Auth, Onboarding, Dashboard, 3-pane Multi-Track Editor + AI Copilot + Time Machine + Export Center, Prompt-to-Video Studio, Admin Monitor).

## 3. Verification and remaining work

- The independent audit reproduced the build, eight existing package tests, the real render and benchmark. The first hardening pass added two passing production JWT tests.
- Acceptance A–H, database isolation, worker recovery, and browser flows were blocked or unverified in this environment.
- Live LLM, Whisper, and TTS verification needs an approved provider or compatible local setup. Stock media, original video generation, Clerk integration, cloud storage, and real-time collaboration require implementation.
- See [FEATURE_MATRIX.md](FEATURE_MATRIX.md) and [CONTINUATION.md](CONTINUATION.md) for current coverage and the next milestone.

## 4. Required Environment Variables (No Secrets)
See `.env.example` for all supported variables. Copy to `.env` before running locally.

## 5. Key Commands
- `npm run build` — Build all packages, API, Worker, and Next.js Web app
- `npm test` — Run package unit & media-engine tests
- `npm run dev` — Run API (`:4000`), Worker, and Web (`:3000`) concurrently
- `node tests/acceptance.mjs` — Run Acceptance Tests A–H against running API & Worker
- `node scripts/benchmark.mjs` — Measure timeline, FFmpeg VideoToolbox, and API latency
