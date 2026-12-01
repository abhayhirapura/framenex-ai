# FrameNex AI — Implementation Plan

This roadmap sequences work so that the application remains runnable, testable, and verifiable after every phase.

## Phase 0 — Environment & Planning
- Inspect macOS arm64 environment, Node.js, MongoDB, FFmpeg, Redis.
- Initialize Git repository, `.gitignore`, `.env.example`.
- Author `ARCHITECTURE.md`, `IMPLEMENTATION_PLAN.md`, `FEATURE_MATRIX.md`, `DATABASE_SCHEMA.md`, `SECURITY.md`, `AGENTS.md`, `PROJECT_STATUS.md`, `CODEX_HANDOFF.md`.

## Phase 1 — Monorepo Foundation, Auth, Database & Design System
- Configure npm workspaces (`apps/web`, `apps/api`, `apps/worker`, `packages/shared`, `packages/timeline-engine`, `packages/media-engine`, `packages/ai-engine`).
- Build `@framenex/shared` with Zod validation schemas, tick/time helpers, RBAC roles, and API types.
- Build MongoDB/Mongoose models (`User`, `Workspace`, `Project`, `MediaAsset`, `TimelineVersion`, `AIConversation`, `ProcessingJob`, `RenderOutput`, `BrandKit`, `Template`, `AuditLog`, `Notification`).
- Implement secure JWT auth (plus optional Clerk adapter), onboarding preferences, workspace/project ownership isolation, rate limiting, CORS, Helmet headers, and OpenAPI spec endpoint (`/api/docs`).
- Build `apps/web` Next.js App Router foundation with near-black studio design tokens, dark/light theme toggle, landing page, auth pages, onboarding wizard, and main creator dashboard.

## Phase 2 — Non-Destructive Timeline & Real Video Editing MVP
- Implement `@framenex/timeline-engine`: integer tick math (`30,000 ticks/sec`), tracks (`video`, `broll`, `audio`, `music`, `text`, `captions`), clips, transitions, keyframes, undo/redo inverse commands, and deterministic validation.
- Implement `@framenex/media-engine`: safe `ffprobe` metadata extraction, thumbnail strip & cover generation, proxy transcoding, silence detection (`silencedetect`), scene detection, audio normalization (`loudnorm`), noise reduction (`afftdn`), timeline-to-FFmpeg filter_complex compiler, and deterministic QA checks.
- Implement multipart/resumable media upload API with magic-byte validation, media streaming with HTTP Range support, and `apps/worker` BullMQ job processors with real progress events over Socket.IO.
- Build the multi-track Nonlinear Editor UI in `apps/web`: toolbar, media bin, HTML5/Canvas preview player synced to timeline ticks, multi-track timeline with zoom/snap/scrub/trim/split/reorder/ripple-delete/undo-redo, properties inspector, and Export Center.

## Phase 3 — AI Autopilot, Conversational Editor & Caption Studio
- Implement `@framenex/ai-engine`: provider adapters (`Groq`, `OpenAI`, `Ollama`, deterministic local rule planner), structured tool definitions (`trim_clip`, `split_clip`, `remove_silence`, `add_captions`, `style_captions`, `add_music`, `adjust_volume`, `apply_color_grade`, `create_short`, `restore_version`), and untrusted-data prompt guards.
- Implement real transcription pipeline (Groq/OpenAI Whisper adapter + local `whisper` binary adapter + deterministic fallback timing when unconfigured), SRT/VTT import/export, word/sentence caption tracks, and burned-in ASS/subtitles rendering in FFmpeg.
- Build Conversational AI Copilot panel inside the editor with Suggest / Review-Before-Applying / Full Autopilot modes, Hindi/English/Hinglish support, action diff preview, per-action undo, and AI Time Machine version comparison.

## Phase 4 — Prompt-to-Video & Creator Studios
- Implement Prompt-to-Video pipeline (`Script -> Storyboard -> Visual Assets / Procedural & Stock Media -> Voiceover TTS -> Background Music -> Captions -> Timeline Assembly -> Render`).
- Clearly distinguish automated composition (stock/procedural visuals + narration) from external generative video providers.
- Implement Shorts & Reels generator (highlight/silence segmentation, 9:16 vertical crop/reframe, caption styling, batch export), Audio Studio controls, Product Ad / Podcast / Faceless workflows, Brand Kits, and Reusable Templates.

## Phase 5 — Production Hardening, QA & Automated Testing
- Automated unit and integration tests for `@framenex/timeline-engine`, `@framenex/ai-engine`, `@framenex/media-engine`, auth/tenant isolation, upload validation, job cancellation/retry, and real FFmpeg end-to-end Acceptance Tests A–H.
- Security audit, Admin Dashboard, telemetry/metrics endpoint, and Apple Silicon benchmark suite.

## Phase 6 — Browser Verification & Handoff
- End-to-end browser verification of landing page, auth, dashboard, upload, timeline edit, AI autopilot, conversational revision, prompt-to-video, shorts generation, and export download.
- Update `TESTING_REPORT.md`, `BENCHMARKS.md`, `FEATURE_MATRIX.md`, `PROJECT_STATUS.md`, `KNOWN_ISSUES.md`, `CHANGELOG.md`, and `CODEX_HANDOFF.md`.
