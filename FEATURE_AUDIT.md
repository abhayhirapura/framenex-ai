# FrameNex AI Feature Audit

This audit reflects the current `main` branch and the CI evidence available on 26 December 2026. “Verified” means the behavior is exercised by unit, media, API acceptance, or Playwright checks; provider-dependent features are not presented as complete without their required credentials or local models.

## Fully working and verified

| Requirement | Evidence |
| --- | --- |
| Authentication, onboarding skip, project creation and persistence | CI browser acceptance creates an account, skips onboarding, creates a project, reloads the editor, and persists a text overlay. |
| Dashboard project thumbnails | Ingest worker persists the first ready thumbnail as the project cover; dashboard renders signed thumbnails with an empty state. |
| Project rename, duplicate, favorite, trash and restore | Real API routes exist; browser coverage now exercises inline rename. |
| Timeline trim, split, move, reorder, ripple delete, undo/redo | Timeline-engine tests plus live manual-edit/export acceptance. |
| Multi-track preview and media upload | Live acceptance covers upload, resumable chunks, signed media, and rendered output. |
| Text/caption overlays, styling and SRT/VTT export | Timeline tests and live caption/export acceptance. |
| Audio volume, fades, pan, loudness and denoise render graph | Media-engine render tests and live AI edit/export acceptance. |
| MP4 rendering, export jobs, cancellation, retry and QA | Live acceptance covers export, cancellation/retry, FFmpeg output and media security. |
| AI silence removal, captions, prompt-to-video and Shorts pipeline | Live CI acceptance covers these workflows using configured local providers and deterministic fallbacks. |
| Responsive landing/auth rendering and editor fullscreen control | Playwright route audit at 1440px/390px; browser test asserts fullscreen control visibility. |
| Live public edge availability | Supplied Azure hostname returned HTTP 200 for `/livez`, `/readyz`, `/auth`, and the public Playwright route sweep reported no console or failed-request errors. |

## Partially working or provider-dependent

| Requirement | Current state | Limitation |
| --- | --- | --- |
| Speech-to-text | Implemented adapters for local Whisper, Groq and OpenAI plus transparent speech-activity fallback. | Real words require a configured provider/model; fallback does not invent transcript text. |
| Hosted AI editing | Structured plans and validated operations are implemented. | Live hosted LLM calls require credentials and are not claimed as verified here. |
| Smart visual search and labels | Local embedding/vision adapters and deterministic frame analysis exist. | Semantic quality depends on an authorized local model endpoint. |
| Advanced tracking/chroma key/multicam/dubbing | Timeline operations and FFmpeg paths exist with unit coverage. | Full browser/live-device parity remains open. |
| Brand kits/templates | Brand kit persistence and application paths exist. | A complete template marketplace/library is not implemented. |
| Collaboration | Review access, notes and playback sharing exist. | Presence and concurrent real-time editing are not complete. |
| WebM and export variants | Export schema supports formats/presets. | Each codec/provider combination still needs a dedicated live acceptance fixture. |

## Missing or blocked

| Requirement | Status |
| --- | --- |
| External generative video/image integrations | Not implemented as a verified feature; provider credentials and cost controls would be required. |
| Automatic Azure deployment and live recovery | Deployment and rollback scripts are implemented and syntax-checked. Live latest-main deployment still requires the user to execute the supplied local MacBook command with Azure CLI credentials. |
| Rollback-capable deployment verification | Not configured because the authorized VM target, deployment credentials and rollback storage are unavailable. |
| Full authenticated visual audit of dashboard/editor | CI browser acceptance covers the dedicated ephemeral test account and core flow; this remote environment has no reusable production credentials, so the live browser sweep intentionally verifies protected redirects rather than signing into a real account. |

## Next implementation targets

1. Exercise every inspector/timeline control with authenticated Playwright coverage in CI.
2. Add export-format-specific fixtures for WebM and caption sidecars.
3. Add persistence for workflow drafts/runs and improve template workflows.
4. Complete collaboration/presence only when its ownership and synchronization model is specified.
5. Resume Azure inspection after interactive `az login` is completed.
