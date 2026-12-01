# FrameNex AI — Codex / Agent Handoff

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

## 3. Verified vs Remaining Work
- **Implemented & Verified**: Auth/RBAC, tenant isolation, project CRUD, multipart upload + magic-byte/FFprobe validation, manual timeline editing (trim/split/reorder/ripple-delete), undo/redo, AI Time Machine restore, AI Autopilot & conversational revision, Prompt-to-Video with TTS + music + captions, 9:16 Shorts extraction, BullMQ cancellation & retry, real MP4/WebM/audio/SRT/VTT rendering & deterministic QA.
- **Requires Provider Configuration**: Cloud LLM (`GROQ_API_KEY` / `OPENAI_API_KEY`), Cloud Whisper (`GROQ_API_KEY` / `OPENAI_API_KEY`), Cloud TTS (`ELEVENLABS_API_KEY`), Stock media (`PEXELS_API_KEY` / `PIXABAY_API_KEY`), Generative video (`RUNWAY_API_KEY` / `REPLICATE_API_TOKEN`), Clerk (`CLERK_SECRET_KEY`), S3 (`STORAGE_DRIVER=s3`, `S3_*`).
- **Remaining / Planned**: Real-time multi-user CRDT/presence collaboration, timestamped review comments UI, Pexels/Pixabay B-roll auto-insertion, and automated Playwright/browser CI suite.

## 4. Required Environment Variables (No Secrets)
See `.env.example` for all supported variables. Copy to `.env` before running locally.

## 5. Key Commands
- `npm run build` — Build all packages, API, Worker, and Next.js Web app
- `npm test` — Run package unit & media-engine tests
- `npm run dev` — Run API (`:4000`), Worker, and Web (`:3000`) concurrently
- `node tests/acceptance.mjs` — Run Acceptance Tests A–H against running API & Worker
- `node scripts/benchmark.mjs` — Measure timeline, FFmpeg VideoToolbox, and API latency
