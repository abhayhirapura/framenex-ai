# Continuation

The previous committed checkpoint is `13b6a02` on `upgrade/framenex-v2`. The follow-up changes are in the working tree because the sandbox denied creation of `.git/index.lock`. Read [PROJECT_STATUS.md](PROJECT_STATUS.md), [AUDIT_REPORT.md](AUDIT_REPORT.md), and [REQUIREMENTS_TRACEABILITY.md](REQUIREMENTS_TRACEABILITY.md) for current evidence.

## Finish Phase 1 verification

1. Use a local session with access to isolated MongoDB, Redis, the API, and the worker. Run `node tests/acceptance.mjs`. The harness includes signed-media range and isolation checks and the resumable checksum path. Run browser playback, download, stop/resume and concurrent-quota checks separately.
2. Verify authorization and quota failures across concurrent requests. Test upload and worker recovery after a process crash. Completed upload receipts support normal request retries, but crash recovery across the database, filesystem, and queue still needs a durable reconciliation policy. Expired session cleanup currently runs on owner activity. Worker crash locks and orphaned files need background cleanup.
3. Add snapshot reconciliation or atomic persistence for project and version writes. Verify concurrent editors and layered ripple behavior. Clip-scoped mapping is tested. Multi-track ripple, keyframes, transitions and preview/export parity remain open.
4. Finish outstanding Phase 1 security items from the master plan, including session lifecycle management, asset reconciliation, and production abuse controls. Test live media expiry and Socket.IO authorization.

## Continue Phase 2

The planner receives authorized clip context and a bounded conversation window. Reviewed editor plans carry their original project revision. Queue long-running AI work with cancellation and bounded retries, implement provider privacy and execution limits, and verify a real configured model using non-private test media. Keep deterministic planning and speech activity evidence separate from live LLM and Whisper results.

Keep feature evidence current for all F01–F41. After each independently verified milestone, checkpoint only the related local files.

## Latest verification and integration commands

Checkpoint `56c1878` was clean when this pass started. The new changes remain in the working tree because Git could not create `.git/index.lock`.

All seven workspaces built and 18 local tests passed, including mocked provider responses, a real FFmpeg render, grant scope/expiry, resumable checksum assembly, multi-asset timing, and Hinglish transcript matching. A–H and the additional signed media, stale revision, and upload checks remained blocked at the first localhost request. A loopback-only retest after approval was still denied. The live model harness was skipped; it requires an explicitly configured provider.

### Run live acceptance outside the sandbox

Use Node 22 or later, FFmpeg, and an isolated local MongoDB and Redis. If those services are already running, use an isolated database and Redis logical database. If the ports are free, these commands start isolated containers bound to loopback only.

```sh
docker run --rm -d --name framenex-test-mongo -p 127.0.0.1:27017:27017 mongo:7
docker run --rm -d --name framenex-test-redis -p 127.0.0.1:6379:6379 redis:7-alpine
npm run build
```

Run the API and worker in separate terminals from the repository root.

```sh
HOST=127.0.0.1 PORT=4000 MONGODB_URI=mongodb://127.0.0.1:27017/framenex_acceptance REDIS_URL=redis://127.0.0.1:6379/9 LOCAL_STORAGE_PATH=./storage/acceptance AI_LLM_PROVIDER=heuristic AI_STT_PROVIDER=off npm run start --workspace=@framenex/api
```

```sh
MONGODB_URI=mongodb://127.0.0.1:27017/framenex_acceptance REDIS_URL=redis://127.0.0.1:6379/9 LOCAL_STORAGE_PATH=./storage/acceptance AI_LLM_PROVIDER=heuristic AI_STT_PROVIDER=off AI_TTS_PROVIDER=macos_say npm run start --workspace=@framenex/worker
```

Run the harness in a third terminal. The expiry flag adds a ten-minute wait and verifies a new byte range against the original fixture after renewal.

```sh
API_URL=http://127.0.0.1:4000 FRAMENEX_VERIFY_GRANT_EXPIRY=1 FRAMENEX_VERIFY_LARGE_MULTIPART=1 node tests/acceptance.mjs
```

Browser renewal and quota contention still need dedicated live checks. To check the browser, keep an editor preview open for over ten minutes, then seek into an uncached section of the clip. Start Next.js explicitly on loopback when running that check. To check quota contention, use the isolated database to set a fixture account's available quota to one file, then submit two uploads concurrently. Verify one succeeds, the other returns 413, and only the successful upload appears in storage usage.

### Run one live model test

Configure `GROQ_API_KEY` for Groq, `GEMINI_API_KEY` and `GEMINI_MODEL` for Gemini, or a running loopback server with `OLLAMA_BASE_URL` and `OLLAMA_MODEL` or `LOCAL_LLM_BASE_URL` and `LOCAL_LLM_MODEL`. The command below sends one synthetic instruction under the selected provider. Only run it with an authorized account and quota.

```sh
AI_LLM_PROVIDER=gemini FRAMENEX_RUN_LIVE_PROVIDER=1 node --env-file=.env tests/provider-integration.mjs
```

### Remaining work

Verify BullMQ jobs outside the sandbox by submitting the existing edit endpoint with `background: true`, then checking and cancelling through the jobs API. Background edits use stored media analysis, finish provider requests within a shared deadline, and give model schema/semantic failures one corrective call. Harden cross-store commit/cancel recovery, add browser progress and render previews, enforce persistent user budgets, and add individual action rollback. Phase 3 search is currently bounded transcript term matching with nearby FFmpeg scene cuts. Real Whisper verification, visual/semantic indexing and content-aware selection are still open.

## Footage editor and Shorts continuation

The prior committed baseline is `b26cae1` on `upgrade/framenex-v2`. This milestone changes the AI routes, editor media bin and inspector, and AI engine highlight selection. Git could not create `.git/index.lock`; these changes remain in the working tree. All seven builds and 21 local tests passed. Acceptance was attempted and stopped before assertions at localhost EPERM. Prior loopback approval is already recorded and should only be retried when the environment changes.

When services are reachable, verify analysis, transcript search and adding an excerpt through the editor using a real transcript fixture. Verify Shorts exports selected source time ranges and preserves caption alignment. The native whisper.cpp adapter and audio conversion are implemented. Once an installed binary and model are available, verify real local inference, then continue visual and semantic indexing and queued AI controls and previews. Evidence-driven Shorts currently ranks windows within the first video clip's source range. Multi-asset and semantic highlight selection remain open.

## Multi-source footage understanding checkpoint

Branch `upgrade/framenex-v2` still points to `b26cae1`. The prior footage/Whisper changes and this pass are in the working tree. Preserve both sets. The earlier Git index and localhost limitations remain in effect. This pass did not repeat those permission requests.

Implemented optional loopback Ollama embeddings for transcript footage search with a bounded 96-segment batch and explicit word-match fallback. Analysis jobs now store up to eight measured grayscale frame samples per asset. Shorts selection considers up to 48 video clips, stays within each source trim, de-duplicates overlapping material from repeated uses of an asset, and can incorporate optional topic words. The transcript search API can return repeated take suggestions and reliable filler candidates when word timestamps are present. These are review results only.

All seven workspace builds and 24 local tests passed. The embedding tests mock HTTP responses. FFmpeg frame sampling and audio conversion executed on real generated fixtures. Native Whisper inference, live embedding inference, worker persistence, browser workflows, and acceptance A–H remain unverified. No Whisper executable or model was found in the configured workspace and installed formula probe. Apple Silicon Homebrew installation would require permitted system writes and a separate model download.

Next implementation targets are native Whisper and Ollama live verification when the environment supports them, local image-model classification and detection, revision-safe application of editorial suggestions and B-roll placement, AI Director previews and action rollback, then licensed stock workflows. Review [REQUIREMENTS_TRACEABILITY.md](REQUIREMENTS_TRACEABILITY.md) before marking additional requirements complete.

## Visual labels, AI review, and stock composition checkpoint

The latest committed baseline on `upgrade/framenex-v2` remains `b26cae1`. Preserve the existing working tree, including earlier uncommitted footage and Whisper changes. Localhost and Git index restrictions documented above still apply. No new permission request was made this pass.

- Optional vision uses a configured local Ollama model to label up to three actual JPEG samples per asset. The worker records completion status and the editor can search saved scene, description, and object labels. These are model predictions from sampled stills. Box localization, temporal tracking, OCR, and live model verification remain open.
- Reviewed AI plans can be previewed without saving. The preview runs validated actions at the expected project revision, and generated music is deferred until apply. Eligible new AI versions retain a bounded checkpoint before their last action. Once the project changes, that action checkpoint cannot be applied. The editor also exposes background AI progress and cancellation using the existing job API.
- Prompt-to-Video supports opt-in Pexels stock per scene, with verified media bytes, provenance and on-screen credits. Unmatched scenes retain editable graphic cards. The studio displays its script, storyboard, and actual planner identity. Template storyboards support Hindi and preserve the requested planned duration. Narration can extend actual assembled duration.

All seven workspaces built and 28 local tests passed. The tests include real FFmpeg extraction of JPEG frames, mocked Ollama and Pexels HTTP traffic, stock download rejection/cleanup, and a Hindi template duration regression. Preview, undo, queue controls, live multimodal inference, live Pexels search/export and acceptance A–H have not been verified against running services.

Next continue with durable AI action histories and usage budgets, cross-store cancellation recovery, revision-safe filler and repeated-take edits, and live verification once loopback and model credentials/runtime are available. Continue the remaining 41-feature plan from the requirements tracker. Stock import carries its provider license and credits, but does not replace real provider and rendered artifact verification.

## Professional editing checkpoint

Branch `upgrade/framenex-v2` still points to `b26cae1`. This checkpoint and earlier uncommitted work remain in the working tree. Preserve both. The documented Git index and localhost restrictions remain unresolved and were not re-requested.

- Browser preview and FFmpeg export share bottom-up visual track ordering. They honor centered scale, rotation, opacity, and alpha crossfades over existing overlap. Inserting a crossfade does not automatically overlap adjacent clips. Footage search also supports placing a muted video excerpt on the B-roll track at the playhead.
- Desktop clips can be dragged to compatible unlocked tracks with frame snapping. Existing keyboard and nudge controls remain available. Long timelines use fewer ruler marks.
- Horizontal and vertical position keyframes can be added or removed from the inspector. Preview and FFmpeg use the same interpolation rules. Split preserves the join position and rebases later keyframes. Eased curves split between keyframes are approximated on the two halves. Speed changes rescale keyframe times.
- Preview and ASS export honor per-clip caption font, size or approximate display scaling, color, bold, alignment and fade/pop animation. Browser and FFmpeg fonts, color transforms and background styling can differ.

All seven workspace builds passed and 31 local tests passed. New evidence includes pixel measurements from an actual FFmpeg layered crossfade, movement of an animated clip off-canvas, and split-boundary continuity. Browser interaction, integrated preview/export parity, and A–H stay unverified. No external model or stock-provider call was made.

Continue with durable AI budgets and rollback, revision-safe application of transcript edit suggestions, live visual and stock verification, keyframes for additional properties, responsive and touch editing, linked multi-track edits, and later phases in the 41-feature tracker.

## Advanced editing and audio checkpoint

Branch `upgrade/framenex-v2` remains at `b26cae1`. Preserve the working tree and all earlier uncommitted changes. The documented Git index and localhost restrictions remained unresolved. No identical permission request was repeated.

- Position and opacity animations use validated clip-local keyframes in preview and export. Slide and wipe transitions render over lower layers. Color controls persist brightness, contrast, saturation, warmth, and vignette. Warmth, vignette, stereo pan, and chroma key are labeled export effects.
- Solid-color chroma key reveals lower video layers in export. General foreground segmentation and chroma-key browser preview remain open.
- A stepped speed ramp expands an ungrouped forward clip into two to eight editable segments. Continuous speed interpolation and grouped ripple remain open. FFmpeg audio now applies the full quarter-speed to four-speed range with chained tempo filters.
- Manual camera cuts use another aligned angle on a separate track and preserve the original timeline end. The editor can add a hidden and muted angle track. Automatic audio synchronization, a multicam grid, and independent audio-follow choices remain open.
- Motion tracking runs as an owner-scoped job and returns a manually seeded local template path sampled from decoded video. The inspector displays returned points. It stops after correlation loss. Applying tracking paths to effects, tracking through occlusion, and re-identification remain open.
- Added clip fade and export pan controls. Live Web Audio panning, compressor/ducking controls, and remaining audio requirements remain open.

All seven workspaces built and 38 local tests passed. Real FFmpeg exports verified chroma key, opacity, slide/wipe, tracked translation, and slowed stereo pan. Synthetic template tests verified stop-on-loss. Live browser and worker workflows and acceptance A–H remain unverified. See [REQUIREMENTS_TRACEABILITY.md](REQUIREMENTS_TRACEABILITY.md) for the remaining 41-feature plan, including pending AI Director budgets, multimodal provider checks, Prompt-to-Video live stock verification, and later phases.

## Motion attachment checkpoint

Branch `upgrade/framenex-v2` remains at `b26cae1`. On resuming FrameNex, the changed and untracked paths and changed source contents were checked for unrelated project artifacts. None were found, and prior uncommitted FrameNex work was preserved.

The clip inspector can attach a completed tracking path to a visual overlay on the current project revision. The timeline maps source timestamps through clip speed and converts normalized movement to timeline pixels at the source's fitted size. It retains the overlay's starting placement and writes bounded horizontal and vertical keyframes. The source must be forward with fixed, unrotated geometry, and the overlay must cover the interval and have no existing position keys.

All seven workspaces built and 39 local tests passed. The new regression verifies trim/speed mapping and displacement. Live worker-to-editor attachment and browser/export parity remain unverified. The prior Git index and localhost restrictions were not re-requested. Continue with tracked effects beyond overlay movement, live chroma key and segmentation, automatic multicam alignment and the remaining requirements.

## Audio automation, Thumbnail Studio, and timestamp cuts

The branch is `upgrade/framenex-v2` at `b26cae1`. Earlier uncommitted work is preserved. No new dependencies were required, and the documented Git-write and localhost restrictions were not re-requested.

- Audio/video clips accept volume keyframes with shared easing. Preview applies the curve within browser volume limits. FFmpeg evaluates the curve after tempo adjustment and before timeline delay.
- The clip inspector can queue a 1280×720 PNG or JPEG from a source video frame or imported image. It supports a title, text color, center/lower-third layout, direct playhead timing, up to three suggestions derived from saved exposure and edge measurements, and signed preview/download. The worker stores the output as project media. Face-aware layout, background masking, provider-generated images, and live integration remain open.
- The AI Director accepts an exact command such as `cut 00:02 to 00:04` without a model. It removes an unambiguous range from one visible, unlocked audio or video clip and leaves later clips at their existing times. LLMs can also use the validated range-cut tool. Multi-track ripple cuts and generalized timestamp commands remain open.

All seven workspaces built and 42 local tests passed. Real FFmpeg output verified both image formats and gain automation in WAV. Browser workflows, live jobs and acceptance A–H remain unverified. The remaining phases are tracked in REQUIREMENTS_TRACEABILITY.md. Continue with editable scale/rotation keyframes, live chroma-key preview, multi-track ripple and broader thumbnail composition.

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

The release adds mobile access to existing dashboard sections and sign-out, uses lockfile installs in all container images, and makes the Compose stack loopback-only with production API and worker settings. See TESTING_REPORT.md for the passing production-mode local run and DEPLOYMENT.md for host prerequisites. Future upgrade work remains in REQUIREMENTS_TRACEABILITY.md. Public deployment has not been attempted.
