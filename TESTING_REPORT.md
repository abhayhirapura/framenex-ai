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

## Footage and highlight milestone

Twenty-one local tests passed, including evidence-ranked highlight selection, source trim bounds, native Whisper JSON parsing and real FFmpeg preparation of Whisper input. Local model inference remains unverified. The Next.js production build and all TypeScript workspace builds passed. Live acceptance generated its FFmpeg fixture before localhost returned EPERM. Live analysis, browser source insertion, and Shorts export remain unverified.

## Multi-source footage milestone

All seven workspaces built and 24 local tests passed. New tests cover multi-asset topic ranking and overlap suppression, mocked local embedding HTTP responses, transcript-based repeated take and filler evidence, and real sampled FFmpeg frame measurements. Live embedding inference, Whisper decoding, A–H, and browser/worker integration remain unverified.

## Visual labels, AI review, and stock composition

All seven workspace builds and 28 local tests passed. Real FFmpeg JPEG extraction was exercised. The Ollama vision and Pexels HTTP responses were mocked. Live services, GUI preview and undo, stock exports, local inference and A–H remain unverified.

## Professional editing pass

All seven workspace builds and 31 local tests passed. FFmpeg rendered the overlapping layers and animated position fixtures and pixel measurements verified their output. A unit test checked position continuity through a split. Browser drag, preview, caption parity and live acceptance remain unverified.

## Advanced editing and audio

All seven workspace builds and 38 tests passed. FFmpeg fixtures verified chroma-keyed and opacity-animated layers, slide and wipe transitions, tracking a translated patch from real decoded frames, and panning and duration at quarter speed. Unit tests verified timeline camera cuts and source-contiguous stepped ramps. Browser and live job integration remain unverified.

Motion attachment checkpoint: all seven workspace builds and 39 local tests passed. Browser and live job integration remain unverified.

Audio automation, Thumbnail Studio, and timestamp cuts: seven workspace builds and 42 local tests passed. FFmpeg verified PNG/JPEG output and applied gain automation. Browser and live job integration remain unverified.

## Studios, workflows, review, and comparison checkpoint

- Screen Recording Studio captures a browser-selected display with supported system audio and optional microphone, then previews and imports the recording. Browser permission, device capture, and upload remain unverified live.
- Dubbing queues a timed script onto a separate muted audio track, guarded by ownership and timeline revision. Hosted speech requires explicit consent. Speech outputs must have a playable audio stream and positive duration. Offline macOS probes produced zero-duration output for English and Hindi in this environment. Successful local synthesis and hosted integration remain open.
- The browser workflow builder validates dependencies and reuses timeline plan preview/apply for silence removal, captions, audio enhancement, and vertical format. Workflows are saved as local drafts. Server persistence, batch execution, and run histories remain open.
- Timeline version history can compare a saved version with the current edit at the same playhead in the preview monitor. Rotation keyframes work in preview and export. Live browser comparison and rotation parity remain unverified.
- Owner-scoped review notes support timestamps and resolution. Shared membership, presence, and synchronization remain open.
- The API exposes bounded readiness and liveness checks and closes HTTP, sockets, queues, Redis, and MongoDB on shutdown. Compose gates service startup on health and binds database ports to loopback. Docker was unavailable in the execution environment.

All seven workspaces built, 46 local tests passed, and the tracked diff passed whitespace validation. The regression suite includes a real FFmpeg rotation render, dubbing timeline assembly and consent validation, and workflow dependency checks. Live acceptance A–H, browser runs, and provider integration remain unverified. Branch upgrade/framenex-v2 is based on b26cae1. Existing and new changes remain in the working tree under the documented Git index restriction.

Continue with scale keyframes, live chroma key and segmentation, audio mixing and ducking, multicam sync, automated dubbing and delivery, studio templates, workflow persistence and scheduling, collaborative access, and the remaining traceability rows.

## Offline speech, project workflows, and render recovery

- Installed Homebrew eSpeak NG 1.52.0 on Apple Silicon. The offline-only path now falls back from macOS say to eSpeak NG. With no hosted provider calls, generated playable WAVs measured 2614 ms for English, 2576 ms for Hindi, and 2555 ms for Hinglish. The Hinglish sample uses a Hindi voice for Romanized text. Voice quality and end-to-end dubbing delivery still need verification. The worker image now declares eSpeak NG as a runtime dependency.
- Editing workflows can be stored to and loaded from an owned project. The API validates both graph shape and dependencies. Local drafts remain available. Batch execution, scheduling, and run history remain open.
- Export attempts recover an existing published output for the same owned job, clean unpublished files on handled failure, reject missing media, and recheck cancellation before publication. Parallel worker and stalled-job behavior still need live verification.
- The API, MongoDB, and Redis ports 4000, 27017, and 6379 returned EPERM on loopback. MongoDB and Redis executables exist. Docker and Podman were absent. No identical permissions were requested again. Live acceptance A–H, browser tests, and container runtime checks remain unverified.
- All seven workspaces built and all 46 local tests passed. The diff passed git diff --check. Branch upgrade/framenex-v2 retains its base b26cae1 and prior uncommitted work under the documented Git index restriction.

Resume with advanced scale and chroma-key preview, more specialized studio workflows, end-to-end dubbing, workflow scheduling and history, collaboration roles, object storage, and multi-worker render testing.

## Scale, track mixing, and podcast workflow checkpoint

- Scale keyframes are editable with shared easing, survive clip splits, and use the same curve in browser preview and FFmpeg export. A real render test verified a change in the visible footprint. Browser parity remains unverified.
- The editor exposes per-track gain and solo for video and sound-bearing tracks through the existing timeline operations. The existing preview and export mixers consume those settings. Browser verification and mixing parity remain open.
- Workflows can now edit up to eight upstream dependencies per action. A podcast cleanup template uses the existing validated silence removal, audio enhancement, and caption actions. Dedicated podcast production tools, live template execution, scheduling, and history remain open.
- The documented localhost, container, and Git restrictions were not re-investigated. Preserve the uncommitted working tree on upgrade/framenex-v2 based on b26cae1.

Resume with live chroma-key preview, automated audio mixing and multicam alignment, specialized studio workflows, workflow scheduling, collaboration roles, object storage, and multi-worker render verification.

All seven workspaces built and 47 local tests passed.

## Studio treatments, caption interchange, and request budgets

- Prompt-to-Video supports product advertisement, faceless narration, and educational lesson treatments. They supply editable defaults and a treatment-specific brief to the existing storyboard and generation worker. Dedicated product media, lesson assessments, and specialized production tools are still open. Live generation was not exercised.
- The editor imports plain-text SRT and WebVTT timing as editable caption clips in a versioned batch of up to 100 cues. Styled WebVTT rendering, broader project interchange, and browser verification remain open.
- Authenticated AI POST routes consume a configurable per-account daily request budget. A MongoDB atomic increment enforces the limit across API processes. The budget endpoint reports used, remaining, and UTC reset time. This counts attempts including invalid requests after authorization. It does not meter tokens, provider cost, compute or job retries. Live concurrency and quota behavior remain unverified.
- All seven workspaces built, 48 local tests passed, and git diff --check passed. Caption regressions covered byte-order marks, multiline SRT, WebVTT cue identifiers and settings, and rejected reversed intervals. Known Git and localhost restrictions were not retried. Existing working tree work is preserved on upgrade/framenex-v2 at b26cae1.

Resume with plugin extension contracts, avatar integration, external project interchange, deeper studio workflows, granular resource budgets, and the other partial requirements.

## Prompt-to-Video production workflow checkpoint

- Studio jobs now expose cancellation, failed-job retry, errors, and actual speech provider attribution. Retry uses an atomic status transition before enqueue and restores a failed state if enqueue throws. Prompt-to-Video retries are limited to failed jobs so a cancelled active attempt cannot race the new one.
- The worker atomically claims an owned queued generation job, aborts cancellable stock work, checks cancellation before saving, and cleans tracked files and media records if assembly fails before publication. Requested narration must produce playable audio. Narration and generated music metadata now use hashes of file contents.
- All seven workspaces built and 48 local tests passed. The diff passed git diff --check. Live recovery, cancellation races, browser interactions, and provider execution remain unverified. Generation publication across MongoDB documents and recovery after sudden worker loss remain open. The documented environment restrictions were not re-investigated and the prior changes remain uncommitted on upgrade/framenex-v2 at b26cae1.

## Channel grading and Brand Studio checkpoint

- Independent red, green, and blue gain controls combine with warmth through shared channel math. Preview uses sRGB component transfer and export uses FFmpeg channel mixing. The new real MP4 regression verifies that green correction changes a neutral frame. Browser parity, grading scopes, LUTs, and secondary corrections remain open.
- Brand Studio loads saved account kits, previews their typography and colors, and applies them to editable caption styling and an optional text watermark in one versioned operation batch. The editor uses existing revision guards. Live account and browser verification, reusable project templates, and graphic brand assets remain open.
- All seven workspaces built and 49 local tests passed. The diff passed git diff --check. Prior uncommitted work remains on upgrade/framenex-v2 at b26cae1. The documented Git and live integration restrictions were not retried.

Continue with advanced VFX and foreground segmentation, multicam synchronization, Avatar Studio, project templates, plugin contracts, object storage, distributed rendering, and shared real-time collaboration.

## Feathered masks, multicam grid, and workflow plugins

- Feathered ellipse compositing supports normalized center, radius and softness controls in the clip inspector. The mask multiplies existing alpha and is applied before export rotation. A real FFmpeg export verified the visible footprint. Browser parity for differently sized source footage, chroma-key preview, and semantic segmentation remain open.
- The paused multicam monitor displays up to four aligned source frames, seeks using each source's trim and speed, and makes a versioned cut to the selected angle. Audio synchronization, simultaneous playback, audio follow, and browser acceptance remain open.
- Versioned workflow plugins can be imported as editable drafts and exported as JSON. The schema and compiler limit execution to registered editing tools. A regression verifies valid manifests and rejects unsupported versions and top-level executable fields. Custom constrained extension APIs, plugin distribution, and browser acceptance remain open.
- All seven workspaces built, 51 local tests passed, and git diff --check passed. Existing uncommitted work is preserved on upgrade/framenex-v2 at b26cae1. Known Git and localhost restrictions were not retried.

Continue with local foreground segmentation, multicam audio alignment, Avatar Studio, cloud storage, distributed rendering, and collaborative membership and synchronization.

## Native foreground cutout checkpoint

- The thumbnail job can extract a selected still or video frame and pass it to a configurable macOS Vision helper. The helper uses local foreground instance segmentation and writes a transparent PNG. Before publication, the media engine requires both foreground and background alpha samples. The job preserves originals, stores a separate signed project asset, and cleans up failed attempts.
- The Swift helper compiled locally. Native inference failed with a Vision Neural Engine model-loading error, including after attempting CPU selection. No successful cutout or live browser workflow was verified. Moving-video masks, an open-source portable inference backend, and worker capability-based routing remain open.
- All seven workspaces built, 51 local tests passed, and git diff --check passed. Existing uncommitted work is preserved on upgrade/framenex-v2 at b26cae1. The documented Git and localhost limitations were not retried.

Continue with a portable segmentation backend and real fixture verification, Avatar Studio, object storage and distributed rendering, and shared collaboration.

## Portable ONNX image and video background removal

- CPU ONNX Runtime and the lightweight U²-Net model now power still-image PNG and transparent video WebM output. The worker reuses a single inference session per video, retains soft alpha with conservative temporal smoothing, and validates the finished video alpha using the libvpx decoder. The editor can preview or download the separate cutout and use it as project media. Timeline export selects the alpha-capable decoder for generated cutouts.
- Video jobs process up to 10 seconds of source footage at 24 fps with a 720-pixel maximum edge and a 240-frame cap. They produce a silent compositing layer. Longer and full-resolution footage, subject controls, worker capability routing, and live browser/API acceptance remain open.
- Installed arm64 ONNX Runtime 1.32.0, NumPy 2.5.5 and Pillow 13.0.0 in an isolated temporary environment. Verified the model checksum against its published reference. Real CPU inference generated a 320×240 transparent PNG and a one-second WebM from a moving fixture. Alpha decoding found 24 distinct alpha frames. FFmpeg composited the WebM over a white timeline layer and rendered an MP4 with both layers visible. This exercised the media engine directly.
- All seven workspaces built and 51 local tests passed. git diff --check passed. The prior work remains uncommitted on upgrade/framenex-v2 at b26cae1. The known localhost/Git restrictions were not retried.

Continue with Avatar Studio, object storage and distributed rendering, shared collaboration, and the remaining traceability rows.

## Streaming cutouts and render snapshot checkpoint

- Video background removal now streams RGBA frames through FFmpeg decoding, a single ONNX inference process, and VP9 encoding. Backpressure bounds memory and avoids frame caches on disk. It handles up to 60 seconds per job and offers 480 px at 15 fps, 720 px at 24 fps, and 1080 px at 30 fps. The frame rate and dimensions are capped by the selected profile. The ONNX process uses recent masks and sampled scene differences to avoid smoothing across abrupt cuts.
- The editor offers duration and quality selection, reports measured frame progress, and cancels through the owned job endpoint. The worker propagates cancellation to decoding, inference, and encoding, and cleans unpublished outputs.
- A real 11-second ONNX run on Apple Silicon produced a 15 fps transparent video with 34 progress callbacks. Cancelling a separate live inference run stopped the pipeline with ABORT_ERR after its first progress callback. Other quality profiles, full 60-second throughput, cancellation through the API and browser, and complex moving subjects still need verification.
- New export requests store the submitted timeline in MongoDB and pass a compact reference through BullMQ. Workers use that snapshot across retries. Older requests fall back to the current project timeline. Job progress responses omit the snapshot. End-to-end distributed and multi-worker verification remains open.
- Existing uncommitted changes are preserved on upgrade/framenex-v2 at b26cae1. Known Git and localhost restrictions were not retried. Continue with Avatar Studio, object storage, shared collaboration and the remaining traceability rows.

All seven workspaces built, 51 local tests passed, and git diff --check passed.

## Private cloud export storage checkpoint

- Render and text-export workers can publish artifacts to a private S3-compatible bucket. Uploads use bounded multipart concurrency and cancellation. The worker writes to job scratch space in S3 mode, records the storage backend after upload, and attempts to delete unpublished objects on handled failure.
- The download route retains existing ownership and signed grant enforcement and streams bytes through the API without exposing bucket credentials or making objects public. Existing local export records continue to download through the local path. Render sources, proxies, and uploads still require filesystem storage shared by the producing and consuming processes.
- A mocked AWS SDK regression verified upload, streamed download, deletion, and invalid-key rejection. All seven workspaces built, 52 local tests passed, and git diff --check passed. No live bucket or multi-worker run was performed.
- Existing changes remain uncommitted on upgrade/framenex-v2 at b26cae1. Known Git and localhost restrictions were not retried. Continue with source object storage, live bucket and cross-worker testing, Avatar Studio, and shared real-time collaboration.

## Cloud source media and render staging

- In optional S3 source mode, validated uploads retain a local ingest copy and publish a private immutable object with an SHA-256 checksum and conditional create. The signed original stream uses S3 and forwards normalized byte ranges. Deletion removes the remote object before local metadata cleanup.
- Render workers stage S3 originals into private per-attempt scratch space, verify size and SHA-256, and clean scratch on completion or handled failure. Workers enforce asset owner and workspace. This supports rendering uploaded cloud originals without a shared mount. Older local assets, generated sources, ingest derivatives, and analysis still use filesystem storage.
- A mocked AWS SDK test covered checksum headers, conditional creation, successful staging, rejection of corrupt bytes, and preservation of an existing staging target. All seven workspaces built, 53 local tests passed, and git diff --check passed. Live S3 upload and range streaming, independent-worker acceptance, and migration remain open.
- Existing uncommitted work remains on upgrade/framenex-v2 at b26cae1. Known Git and localhost restrictions were not retried. Continue with cloud derivatives and generated sources, live worker verification, shared real-time collaboration, and Avatar Studio.

## Shared review and cloud ingest derivatives

- Owners can grant and revoke review access for up to 20 existing accounts. Reviewers can read and write timestamped notes from a dedicated page. Owners resolve or reopen notes. Review access does not grant editor, source media, or export permissions.
- Redis and authenticated Socket.IO rooms deliver project-scoped review invalidations. Clients re-read authorized state on notifications, reconnects, and periodic refresh. Revoked reviewers receive an invalidation and their next fetch clears the view. Shared playback, presence and concurrent timeline editing remain open.
- Ingest workers can stage a checksummed cloud original in isolated scratch, generate proxy and thumbnail derivatives, and publish both to private object storage. Signed endpoints stream cloud thumbnails and byte-range proxies. Local derivatives remain supported. Existing generated media, analysis and legacy migration remain open.
- All seven workspaces built, 53 local tests passed and git diff --check passed. Added a live acceptance scenario for permission grant, note creation, owner-only resolution and revocation. The suite was syntax-checked. Live Socket.IO, browser, and S3 derivative checks remain unverified due to the existing restrictions.
- Existing changes remain uncommitted on upgrade/framenex-v2 at b26cae1. Continue with Avatar Studio, shared playback and timeline collaboration, cloud generated assets, and migration.

## Shared playback and source migration checkpoint

- A project owner can publish a specific MP4 or WebM export to the review page, then play, pause, seek, or stop sharing for all authorized reviewers. Playback uses a persisted server timestamp and the existing Redis and Socket.IO invalidation path. The player resynchronizes on metadata load and periodically corrects drift.
- Review video grants are scoped to the chosen render and playback route. Every byte-range request rechecks active publication and account membership. No source-media or export-download access is granted. A local regression verified that review grants cannot be reused for the download route or another render.
- New generated thumbnails and foreground cutouts use private source storage when configured. They can stream through existing signed media routes and be staged by render workers. Other generated jobs still publish locally by default.
- The legacy source migration utility scans bounded batches without writing by default. Apply mode validates local bytes, conditionally copies them, and changes the matching record only after upload or verification of an already uploaded matching object. Local files are retained. The utility was compiled but has not been run against a database or bucket.
- All seven workspaces built, 54 local tests passed, and git diff --check passed. Live playback, drift across devices, revocation during playback, and cloud migration remain unverified. Existing uncommitted changes were preserved on upgrade/framenex-v2 at b26cae1.

Continue with genuine Avatar Studio, editor membership and conflict handling, cloud publication for remaining generated jobs, and full live acceptance.

## Concurrent owner sessions and cloud generated media

- Revision-checked manual edits publish timeline invalidations to the owner's active sessions. After a revision conflict, the editor can retry once for clip-local changes if the original clip, track, and canvas still match. Structural operations, overlapping edits, and locked tracks are rejected and the latest timeline is loaded. Concurrent multi-user editing permissions remain open.
- Private object storage now covers existing generated media producers: dubbing, Prompt-to-Video narration and licensed footage, generated music, thumbnails, and foreground cutouts. Assets are tagged only after upload. Failure cleanup attempts to remove unpublished objects. Copies remain on local storage for services that still read from filesystem paths.
- All seven workspaces built, 55 local tests passed, and git diff --check passed. Regression coverage confirms independent edits can rebase while same-clip edits, locked tracks, and ripple operations cannot. Socket updates across browser sessions and cloud jobs have not been exercised live. Existing changes are preserved on upgrade/framenex-v2 at b26cae1.
- Avatar Studio still requires a supported, verifiable generation provider or local model. Continue with Avatar Studio, delegated editor roles and conflicts, generated-media analysis on independent workers, and live S3 and collaboration checks.

## Recovery checkpoint after the parallel run

- Avatar Studio has a queued HeyGen v3 integration with explicit consent, account and avatar/voice allowlists, background and aspect options, signed preview, validated MP4 import, and local or private storage. No hosted request was made. Provider contract tests are mocked.
- Delegated editors have a dedicated project workspace, scoped media access, real-time invalidation, and revision-checked timing, transform, audio and color edits. Owners manage access. Automatic rebase applies only to previously supported independent changes. Two-account browser and live authorization still require verification.
- Independent workers stage private object sources for ingest, analysis, tracking, cutouts and render. Staging rejects length and SHA-256 mismatches. Render retries use a canonical output record per job. Live storage and leases across multiple workers remain unverified.
- Multicam audio analysis is queued and can be applied to an alternate angle on the analyzed revision. Real FFmpeg fixtures cover the positive and negative offset and ambiguous matches. Browser application and simultaneous angle playback remain open.
- Installed Apple Silicon whisper.cpp 1.9.6 and checksum-verified Whisper Base under the ignored storage directory. English CPU inference returned genuine text and 17 timed words on a synthesized speech fixture; word recognition was imperfect. Tiny failed Hindi auto-detection, and Base misidentified automatic Hindi and produced a different script when Hindi was forced. Hindi and Hinglish accuracy remain open. Silence and undecodable files produce no substitute captions.
- All 41 requirements remain partially implemented under the full acceptance criteria. Preserve the working tree on upgrade/framenex-v2 at b26cae1. Known Git and localhost restrictions remain documented. Continue with live acceptance and browser verification, longer transcription and transcript editing, remaining editing controls, AI and studio depth, and deployment smoke tests.

- Follow-up verification built all seven workspaces and passed all 60 local tests. The workspace test scripts now discover both root-level and nested compiled tests. The live acceptance script passed syntax checking and git diff --check passed.
- A real 128-second English fixture produced two native Whisper window completions, 27 timed words across three segments, and no retained captions in the silent gap. The second spoken portion was mapped to 121.014 seconds. Tests for word grouping, overlap ownership and silence fallback passed. Live job cancellation and multilingual accuracy remain open.
- The shared cloud source helper is used by the AI Director as well as media jobs, so on-demand silence and transcript context can stage private cloud sources independently. Hosted Whisper file uploads are bounded and streamed.
- Deployment readiness remains unverified. Live browser, Socket.IO, real S3 and multiple worker acceptance require local services or a configured test environment. Hosted Avatar generation awaits configured, authorized provider use. No external deployment or Git push was performed.

## Acceptance gap checkpoint

- Text corrections to genuine source transcripts use owner-scoped revision checks. The editor exports corrected SRT, clears outdated word timings only for the edited cue, and preserves manual edits when analysis reruns.
- Timeline touch and stylus drag, keyboard nudges, and compatible-lane feedback are implemented. Version comparison can play two timelines with one clock and current-edit audio. Preview behavior also accounts for hidden unmuted tracks and refreshes signed grants by their advertised TTL.
- Session-token verification, AI quota failure behavior, and shared byte-range normalization have dedicated local regressions. The live acceptance script now asserts exact signed media bytes, suffix seeking and invalid ranges.
- A real ONNX Detail cutout produced 1080×606 video at 30 fps. A local arm64 benchmark measured a 1,500-clip, 50-operation batch at 414 ms before and 10 ms after removing repeated whole-timeline clones. Tests verify sequential equivalence and isolation on a late operation failure.
- Live browser, API/Redis/worker, cloud and hosted provider acceptance are still required. Known localhost and Git restrictions were not retried. Continue on upgrade/framenex-v2 at b26cae1 with existing changes preserved.

- Final verification built all seven workspaces, passed 66 local tests, and passed acceptance-script syntax and tracked diff checks. Compose YAML parsed and contains a persistent Redis append-only volume. Container startup and service interaction remain unverified.
- Docker excludes local secrets, media, models, and generated build outputs from its build context. The worker runs Node directly to receive termination signals.

- Production dependency audit initially flagged Zod and the PostCSS nested under Next.js. Upgraded Zod to 4.6.7, preserved partial timeline patch semantics, and locked Next.js to patched PostCSS 8.5.34. The repeat production npm audit found zero known vulnerabilities.
- Actual ONNX inference processed the full 60-second Fast profile and produced a 480×270, 15 fps alpha WebM. The synthetic fixture took about 350 seconds on this machine. This verifies the duration path and highlights a throughput gap for professional workloads. The earlier Detail fixture verified 1080×606 at 30 fps.
- After dependency remediation, all seven workspaces built, all 67 local tests passed, and the acceptance script syntax and git diff --check passed. Full acceptance totals remain 0 accepted and 41 partial.

## Interchange, timed captions, and podcast recovery

- Recovered prior subagent work without discarding local changes. The export worker now handles ASS styled subtitles, OpenTimelineIO cut lists and selected-clip rendering from pinned snapshots.
- OTIO preserves source trims, gaps, media identity and track order. It excludes captions, procedural layers and effects, and rejects reversed, retimed or same-track overlapping cuts. Media must be relinked from original files. No application compatibility is assumed.
- Timed caption emphasis uses mapped transcript timings and is cleared when text corrections invalidate it. Podcast notes use authorized genuine transcript excerpts and validated cue-based chapters. Hosted inference for podcast notes remains unverified.
- The branch remains upgrade/framenex-v2 at b26cae1. Live browser, API, provider, and independent-worker acceptance are still open.

## Interchange verification and native import

- The official OpenTimelineIO 0.18.1 Python 3.9 adapter read a fresh export and verified its exact gap, trim, duration, and relative media reference. Application-specific editor compatibility remains unverified.
- FFmpeg Full 9.1 with libass passed the render test for changing caption emphasis. The previously empty local FFmpeg paths now point to that installed build. This resolves the local caption-render dependency.
- The dashboard can import FrameNex timeline JSON into a new project. The server preserves canvas and clip state and requires all referenced media to be owned in the active workspace. The acceptance script tests both the owner and a different account, but live execution remains blocked by the documented environment.
- All seven workspaces built and all 73 local tests passed without skips. Acceptance script syntax and git diff --check passed. All 41 requirements remain partial under the original full criteria.

## Live acceptance runner checkpoint

- CI now starts isolated MongoDB and Redis, boots the built API, worker, and web application, checks readiness, and runs the existing A–H acceptance script with large multipart and grant-expiry cases enabled. It also runs a Chromium test for registration, project creation, and persistence of an editor timeline change after reload.
- Playwright discovery, workflow YAML parsing, and acceptance script syntax passed. The runner was not dispatched remotely. The current sandbox still returned EPERM for approved loopback ports 4000, 27017 and 6379, so browser/API/worker results remain unverified.
- The production WebSocket path now resolves to patched ws 8.23.1. This avoids downgrading the Socket.IO client in response to npm's advisory.
- Private S3, hosted providers and multiple independent worker acceptance remain open. No external deployment or Git push was performed. All uncommitted work remains preserved.
- All seven workspaces built, all 73 local tests passed without skips, and npm audit reported zero known vulnerabilities after locking the patched WebSocket package.

## Isolated live acceptance on December 2, 2026

- Standard database ports were occupied. A narrowly scoped approved run used MongoDB 27018, Redis 6381, API 4001 and web 3001 on loopback with temporary data. All service processes started, readiness returned true and the harness stopped its own processes afterward.
- The first live run exposed a cancelled render attempt overwriting the status of a replacement retry. Render retries now use a distinct BullMQ ID, and render status writes and cancellation delivery are scoped to that ID.
- The fixed stack passed actual A–H, including real local Whisper transcription from spoken eSpeak fixtures, real FFmpeg outputs, and cancel/retry. It also passed the resumable checksum suite, over-128-MiB upload, and expired signed grant rejection followed by successful byte-range seeking on a renewed grant. The UI passed a Chromium registration, project creation and edit-persistence test.
- The grant test used a 30-second configured lifetime while the production default remains 600 seconds. The AI edit workflow used the deterministic fallback. The transcription and narration engines ran locally and genuinely. No hosted LLM, avatar, stock, S3 or multi-worker failover was verified.
- The API and worker rebuilt and all 73 local tests also passed. No remote workflow, push, or deployment was performed. Preserve the existing working tree on upgrade/framenex-v2 at b26cae1. All 41 requirements remain partial under the full master criteria.
- A second live run passed cross-account transcript edit rejection, owner correction, stale-revision rejection, shared review playback byte ranges and revocation, plus A–H and Chromium again.

## Local release verification on December 2, 2026

- All seven workspaces built. All 75 local tests passed with zero skips or failures. The rendered WAV regression verified that dialogue reduced the music level and that the level recovered afterward. Studio preview parity remains open.
- A real CPU-only llama.cpp session with Qwen2.5-0.5B-Instruct generated a validated 9:16 canvas edit. The executor applied it and reported the local provider. The checksum-verified model is in ignored local storage at `storage/models/framenex-qwen.gguf`. The separate A–H workflow continued to exercise the deterministic planner.
- The rebuilt isolated API, database, Redis, worker and web stack passed all A–H workflows, review grant revocation, signed media range and ownership checks, resumable integrity and Chromium editor persistence. The earlier over-128-MiB and grant-expiry passes remain separate evidence.
- The web image now receives the public API URL at build time. Container runtime validation, live S3, hosted integrations, independent-worker failover and broader original feature acceptance remain open. Original criteria still yield 0 fully accepted and 41 partially implemented. The existing changes remain preserved on `upgrade/framenex-v2` at `b26cae1`. No remote push or deployment was performed.

## Stable release checkpoint

All seven workspaces built and 75 local tests passed with zero failures and skips. The isolated production-mode API and worker passed live acceptance A–H, signed media, review revocation and resumable upload checks. Chromium passed registration, mobile dashboard navigation, project creation and timeline persistence. Compose YAML, loopback port bindings and production environment checks passed. A container runtime was unavailable, so container startup and public HTTPS were not exercised. The original feature tracker retains its acceptance gaps.
