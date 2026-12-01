# FrameNex AI

**Your imagination. AI handles the editing.**

FrameNex AI is an AI-native video creation and non-destructive editing platform built as a TypeScript monorepo optimized for Apple Silicon and standard Linux/Docker deployments.

## Core Experiences
1. **AI Autopilot & Conversational Editing**: Upload raw footage and give natural-language instructions (English, Hindi, Hinglish) to generate and execute validated timeline edits, silence removal, captions, audio cleanup, and color presets.
2. **Prompt-to-Video Composition**: Turn a prompt, script, or article into an editable multi-track video timeline with storyboard scenes, TTS narration, animated captions, and background audio.
3. **Professional Multi-Track Editor**: Frame/tick-accurate non-destructive timeline editor (`30,000 ticks/s`), split, trim, ripple delete, reorder, audio mixing, caption studio, version history (AI Time Machine), and real FFmpeg export.

## Workspace Layout
- `apps/web` — Next.js App Router studio UI & landing page
- `apps/api` — Express REST API, auth, upload streaming, Socket.IO gateway & OpenAPI docs
- `apps/worker` — BullMQ background workers for FFprobe/FFmpeg ingest, analysis, AI orchestration & export
- `packages/shared` — Shared Zod schemas, tick helpers, RBAC & contracts
- `packages/timeline-engine` — Deterministic non-destructive timeline engine & undo/redo replay
- `packages/media-engine` — Safe FFmpeg/FFprobe wrapper, Apple Silicon VideoToolbox support & QA auditor
- `packages/ai-engine` — Provider-independent AI Director, specialist agents & tool validators

## Quick Start
1. Ensure MongoDB (`27017`), Redis (`6379`), and FFmpeg/FFprobe are installed and running.
2. Copy `.env.example` to `.env` and set `JWT_SECRET`.
3. Install & build:
   ```bash
   npm install
   npm run build
   ```
4. Start API, Worker, and Web apps:
   ```bash
   npm run dev
   ```
5. Open `http://localhost:3000`.
