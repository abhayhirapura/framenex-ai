# FrameNex AI — Testing Report

## Current pass

All seven builds and 18 local tests passed. Three provider tests use mocked HTTP responses. They cover Gemini correction and timestamp execution, loopback provider configuration and cancellation, and transparent fallback. A separate live model check was skipped. The API acceptance harness stopped before its first assertion with localhost EPERM. The new thumbnail/download, expired grant renewal, stale revision, cleanup, and larger multipart checks are unverified. See [CONTINUATION.md](CONTINUATION.md) for exact live testing commands.

## Phase 1 follow-up

14 local tests passed. The new signed-media and resumable HTTP assertions were added to the acceptance harness. The harness was blocked at its first API fetch by EPERM. Browser, live queue and provider checks remain unverified.

## Independent run on December 1, 2026

Eight baseline tests and two production JWT regression tests passed. A–H stopped at the first localhost API call with EPERM. Browser and live provider checks were not run. The following prior-session results are historical. See [AUDIT_REPORT.md](AUDIT_REPORT.md).

## 1. Automated Package Unit & FFmpeg Render Tests (`npm test`)
Executed on Apple Silicon (`arm64`, macOS, Node `v26.13.1`, FFmpeg `9.1`):

- **`@framenex/timeline-engine`** (5 / 5 passed):
  - `createDefaultTimeline` initializes expected tracks and tick duration
  - `ADD_CLIP`, `SPLIT_CLIP`, `REORDER_CLIPS`, `REMOVE_CLIP` (ripple) behave deterministically
  - `TRIM_CLIP` rejects exceeding source media duration
  - `removeTimeRangesFromTrack` cuts silences and compacts timeline
  - `exportCaptionsToSRT` and `exportCaptionsToVTT` produce valid subtitle files
- **`@framenex/media-engine`** (1 / 1 passed):
  - Detects FFmpeg/FFprobe capabilities, synthesizes audio bed, burns ASS subtitles, renders MP4, and runs deterministic `runDeterministicQA` checks
- **`@framenex/ai-engine`** (2 / 2 passed):
  - AI planner handles conversational edit and follow-up style/volume changes (`#FACC15` subtitles, music volume)
  - Prompt-to-Video planner produces multi-scene storyboard matching requested duration

## 2. End-to-End Acceptance Tests A–H (`node tests/acceptance.mjs`)
Executed against live `apps/api` (`:4000`), `apps/worker` (BullMQ), MongoDB `7.0.34`, Redis `8.12.0`, and FFmpeg `9.1`:

- **Health Check**: Verified MongoDB, Redis, and FFmpeg online.
- **Invalid Upload Security**: Verified spoofed plain-text `.mp4` rejected via magic-byte check (`400`).
- **Test A — Manual Editing**: Uploaded real 6s MP4, trimmed, split, reordered, exported MP4 via BullMQ worker (`721ms` render time), verified 5000ms output duration and QA pass.
- **Test B — AI Editing**: Ran `"Remove unnecessary pauses, add subtitles and improve the audio."` in `autopilot` mode; verified silence removal, caption clips added, and `denoise`/`normalizeLoudness` enabled.
- **Test C — Conversational Revision**: Ran `"Make subtitles yellow and reduce background music to 20%"` on same project; verified `captionStyle.color === '#FACC15'` and music track volume `0.2`.
- **Test D — Prompt-to-Video**: Generated 15s motivational video with macOS `say` TTS narration, synthesized ambient music, and captions; rendered and verified playable MP4.
- **Test E — Shorts Generation**: Extracted vertical `9:16` (`1080x1920`) editable short projects from uploaded video.
- **Test F — Job Recovery**: Enqueued render, cancelled via `POST /api/jobs/:jobId/cancel` (`status: 'cancelled'`), safely retried via `POST /api/jobs/:jobId/retry` until `completed`.
- **Test G — Cross-User Security Isolation**: Verified User B receives `403` on User A's project, media stream, and export download.
- **Test H — Version History**: Restored earlier timeline snapshot (`v2`) and verified original uploaded media SHA-256 hash remained completely intact.

## 3. Live Browser Verification (`http://localhost:3005`)
Verified via automated browser inspection:
- Landing page (`/`): dark theme, responsive layout, interactive 3-mode switcher (`0` console/network errors).
- Registration & Onboarding (`/auth?mode=register` → `/onboarding` → `/dashboard`): real JWT signup + onboarding completion (`0` console/network errors).
- Dashboard (`/dashboard`) & New Project Creation → Multi-Track Editor (`/editor/[id]`): 3-pane layout, timeline tracks, Add Text Overlay (`v2`), Inspector/Captions/Export tabs, and Prompt-to-Video Studio (`/studio/prompt-to-video`) verified with `0` console/network errors.
- Layout issues caught during initial browser run (dialog centering, preview pane width at `1280x800`, timecode wrapping, and AI Copilot input pinning) were subsequently fixed and rebuilt.
