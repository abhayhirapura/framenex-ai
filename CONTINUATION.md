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
