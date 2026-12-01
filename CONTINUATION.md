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
