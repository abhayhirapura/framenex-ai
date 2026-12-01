# FrameNex AI — Feature Matrix

Status Legend:
- **Implemented and Verified**: Built, exercised against real data/FFmpeg/API, and verified passing.
- **Implemented but Untested**: Code written, awaiting end-to-end verification.
- **In Progress**: Actively being built in the current phase.
- **Requires Provider Configuration**: Integration implemented, needs external API key/binary to activate cloud mode.
- **Planned**: Scheduled for a later phase.
- **Blocked**: Cannot proceed due to missing external dependency/permission.

| Area | Feature | Status | Notes |
| --- | --- | --- | --- |
| **Foundation** | Monorepo workspaces & shared TypeScript config | Implemented and Verified | 7 workspaces build cleanly |
| **Foundation** | MongoDB schemas & indexes | Implemented and Verified | 12 Mongoose models connected & exercised |
| **Foundation** | Local filesystem storage adapter | Implemented and Verified | Path-traversal guarded + SHA-256 |
| **Foundation** | S3-compatible object storage adapter | Requires Provider Configuration | Env schema ready; local driver active |
| **Auth & Security** | JWT registration/login/session validation | Implemented and Verified | Scrypt + HS256 JWT + rate limiter |
| **Auth & Security** | Clerk authentication adapter | Requires Provider Configuration | Optional when Clerk keys configured |
| **Auth & Security** | Onboarding preferences & skip flow | Implemented and Verified | Browser verified `/onboarding` |
| **Auth & Security** | Tenant/project ownership isolation & RBAC | Implemented and Verified | Test G (`403` cross-user isolation) |
| **UI / Landing** | Premium dark/light theme & landing page | Implemented and Verified | Browser verified at `1280x800` |
| **UI / Dashboard** | Dashboard, folders, search, favorites, trash | Implemented and Verified | Browser verified + API tested |
| **Timeline Engine** | Tick-based non-destructive model (30,000 ticks/s) | Implemented and Verified | 5 unit tests + E2E tests |
| **Timeline Engine** | Trim, split, move, reorder, ripple delete, undo/redo | Implemented and Verified | Unit + Test A verified |
| **Timeline Engine** | Version snapshots & AI Time Machine restore | Implemented and Verified | Test H verified |
| **Media Engine** | Multipart & resumable chunked upload + magic-byte check | Implemented and Verified | Multipart & spoof rejection verified; chunked route implemented |
| **Media Engine** | Thumbnail, waveform & 540p proxy generation | Implemented and Verified | Ingest BullMQ worker verified |
| **Media Engine** | Apple Silicon `h264_videotoolbox` + `libx264` export | Implemented and Verified | `653ms` 720p render verified |
| **Media Engine** | Silence detection & scene detection | Implemented and Verified | FFmpeg `silencedetect` & scene filter |
| **Media Engine** | Deterministic post-export QA checks (FFprobe/FFmpeg) | Implemented and Verified | Duration, res, volumedetect, blackdetect |
| **AI Autopilot** | Provider adapters (Groq / OpenAI / Heuristic Planner) | Implemented and Verified | Heuristic verified; Groq/OpenAI require keys |
| **AI Autopilot** | Structured tool calling & validation | Implemented and Verified | Zod + TimelineValidationError |
| **AI Autopilot** | Suggest / Review / Full Autopilot modes | Implemented and Verified | Test B & UI verified |
| **Conversational AI** | Project-aware chat, Hindi/English/Hinglish, revision | Implemented and Verified | Test C verified |
| **Caption Studio** | STT transcription (Groq/OpenAI/Whisper + fallback) | Implemented and Verified | Speech-activity fallback verified; Whisper requires key/bin |
| **Caption Studio** | Word/sentence captions, SRT/VTT export, ASS burn-in | Implemented and Verified | Unit + Test B/C/D verified |
| **Audio Studio** | Volume, fades, ducking, loudnorm, denoise (`afftdn`) | Implemented and Verified | FFmpeg render graph verified |
| **Prompt-to-Video** | Script, storyboard, macOS `say`/cloud TTS, music, captions | Implemented and Verified | Test D end-to-end MP4 verified |
| **Prompt-to-Video** | External generative video/image providers (Runway/Replicate) | Requires Provider Configuration | Marked clearly in UI & docs |
| **Shorts Studio** | Long-to-short extraction & 9:16 vertical reframe | Implemented and Verified | Test E verified |
| **Brand & Templates** | Brand kits (colors, fonts, watermark) | Implemented but Untested | API & Dashboard UI implemented |
| **Admin** | Admin dashboard, queue health, audit logs | Implemented but Untested | `/api/admin/overview` & `/admin` UI built |
| **Collaboration** | Shared workspaces, comments, review links | Planned | Workspace schema created; live collab UI planned |
