# FrameNex AI feature matrix

Independent evidence from the December 2026 audit and first hardening pass. See [Audit report](AUDIT_REPORT.md) for the baseline and [Requirements traceability](REQUIREMENTS_TRACEABILITY.md) for F01–F41.

| Area | Feature | Status | Evidence |
| --- | --- | --- | --- |
| **Foundation** | Monorepo workspaces & shared TypeScript config  | IMPLEMENTED_AND_VERIFIED | Four packages and both Node apps compiled, web production build passed. |
| **Foundation** | MongoDB schemas & indexes  | IMPLEMENTED_BUT_UNTESTED | Models inspected. Live MongoDB checks blocked. |
| **Foundation** | Local filesystem storage adapter  | IMPLEMENTED_BUT_UNTESTED | Adapter compiles and is eligible for version control. Live storage workflow blocked. |
| **Foundation** | S3-compatible object storage adapter  | NOT_IMPLEMENTED | Local adapter is wired. |
| **Auth & Security** | JWT registration/login/session validation  | IMPLEMENTED_BUT_UNTESTED | Production secret regression tests passed. Live auth blocked. |
| **Auth & Security** | Clerk authentication adapter  | NOT_IMPLEMENTED | Built-in JWT is wired. |
| **Auth & Security** | Onboarding preferences & skip flow  | IMPLEMENTED_BUT_UNTESTED | Browser workflow pending. |
| **Auth & Security** | Tenant/project ownership isolation & RBAC   | PARTIALLY_IMPLEMENTED | Added scoped grants and asset checks. Local grant tests passed. Live isolation pending. |
| **UI / Landing** | Premium dark/light theme & landing page  | IMPLEMENTED_BUT_UNTESTED | Web build passed. Browser workflow pending. |
| **UI / Dashboard** | Dashboard, folders, search, favorites, trash  | IMPLEMENTED_BUT_UNTESTED | Browser and API verification pending. |
| **Timeline Engine** | Tick-based non-destructive model (30,000 ticks/s)  | IMPLEMENTED_AND_VERIFIED | Core timeline unit tests passed. |
| **Timeline Engine** | Trim, split, move, reorder, ripple delete, undo/redo  | PARTIALLY_IMPLEMENTED | Operation tests passed for trim, split, reorder and ripple remove. End-to-end editor verification pending. |
| **Timeline Engine** | Version snapshots & AI Time Machine restore  | IMPLEMENTED_BUT_UNTESTED | Restore code inspected. Test H blocked. |
| **Media Engine** | Multipart & resumable chunked upload + magic-byte check   | PARTIALLY_IMPLEMENTED | Local manifest, resume and SHA-256 tests passed. Live quota, queue and browser checks pending. |
| **Media Engine** | Thumbnail, waveform & 540p proxy generation  | IMPLEMENTED_BUT_UNTESTED | Ingest worker exists. Live worker test blocked. |
| **Media Engine** | Apple Silicon `h264_videotoolbox` + `libx264` export  | PARTIALLY_IMPLEMENTED | Real libx264 export and QA passed. VideoToolbox encoder advertised by FFmpeg. |
| **Media Engine** | Silence detection & scene detection  | IMPLEMENTED_BUT_UNTESTED | FFmpeg analysis code exists. Representative fixtures pending. |
| **Media Engine** | Deterministic post-export QA checks (FFprobe/FFmpeg)  | IMPLEMENTED_AND_VERIFIED | Media unit test rendered procedural video and ran QA. |
| **AI Autopilot** | Provider adapters (Groq / OpenAI / Heuristic Planner)  | PARTIALLY_IMPLEMENTED | Deterministic planner passed. Live provider calls pending. |
| **AI Autopilot** | Structured tool calling & validation  | PARTIALLY_IMPLEMENTED | Plans and timeline ops are schema validated. Full authorized tool registry pending. |
| **AI Autopilot** | Suggest / Review / Full Autopilot modes  | PARTIALLY_IMPLEMENTED | Mode endpoints exist. Test B blocked. |
| **Conversational AI** | Project-aware chat, Hindi/English/Hinglish, revision  | PARTIALLY_IMPLEMENTED | Rule-based follow-up planner passed. Live conversation persistence and multilingual tests pending. |
| **Caption Studio** | STT transcription (Groq/OpenAI/Whisper + fallback)  | REQUIRES_PROVIDER_CONFIGURATION | Whisper adapters present. Live transcription pending. Speech activity is a separate fallback. |
| **Caption Studio** | Word/sentence captions, SRT/VTT export, ASS burn-in   | PARTIALLY_IMPLEMENTED | Subtitle export and clip-scoped timing passed local tests. Live transcript and render parity pending. |
| **Audio Studio** | Volume, fades, ducking, loudnorm, denoise (`afftdn`)  | PARTIALLY_IMPLEMENTED | Render graph has audio processing. Feature-level and browser tests pending. |
| **Prompt-to-Video** | Script, storyboard, macOS `say`/cloud TTS, music, captions  | PARTIALLY_IMPLEMENTED | Storyboard unit test passed. Generated composition and provenance verification pending. |
| **Prompt-to-Video** | External generative video/image providers (Runway/Replicate)  | NOT_IMPLEMENTED | No original image/video generation integration verified. |
| **Shorts Studio** | Long-to-short extraction & 9:16 vertical reframe  | PARTIALLY_IMPLEMENTED | Shorts flow exists. Content-based selection and test E pending. |
| **Brand & Templates** | Brand kits (colors, fonts, watermark)  | PARTIALLY_IMPLEMENTED | Brand kit routes exist. Full template workflow pending. |
| **Admin** | Admin dashboard, queue health, audit logs  | IMPLEMENTED_BUT_UNTESTED | Admin UI and API exist. Live verification pending. |
| **Collaboration** | Shared workspaces, comments, review links  | PLANNED | Workspace models exist. Shared live editing pending. |
| **Auth & Security** | Expiring signed media, captions and exports | IMPLEMENTED_BUT_UNTESTED | Unit tests cover expiry and scope. Live API and browser checks are pending. |

| **AI Autopilot** | Gemini and loopback model transport, queued project edit | PARTIALLY_IMPLEMENTED | Mocked transport tests passed. Live provider, BullMQ, previews and action rollback pending. |
| **Media Analysis** | Search saved Whisper transcript text and nearby scene cuts | PARTIALLY_IMPLEMENTED | Unicode term matching tested. Live authorization, semantic search and visual indexing pending. |
