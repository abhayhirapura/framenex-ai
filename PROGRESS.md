# FrameNex AI Upgrade Progress

This checklist is the handoff state for the autonomous upgrade loop. Update it after each verified change.

## Verified

- [x] Monorepo production build
- [x] Workspace typecheck with dependent package artifacts
- [x] Unit, media-engine, timeline, and API tests
- [x] Same-origin production API fallback
- [x] Loopback-safe Compose service bindings
- [x] Nginx reverse proxy configuration with Socket.IO upgrades
- [x] Public hostname DNS resolution checked; endpoint currently times out
- [x] PR #1 production hardening merged into `main`
- [x] PR #3 dashboard thumbnails and CI reliability fixes merged into `main`
- [x] Browser acceptance workflow passes against the live CI stack
- [x] Live API, worker, render, upload, AI, and isolation acceptance passes in CI

## In progress

- [ ] Browser-driven responsive UI review beyond the existing acceptance flow
- [ ] Resolve or explicitly document the optional local `libass` test dependency
- [ ] Add verified automatic deployment workflow for an authorized Azure target

## Remaining product acceptance

- [x] Exercise authenticated upload, editing, AI, persistence, and export against MongoDB/Redis/FFmpeg in CI
- [ ] Verify every major editor control with Playwright
- [x] Verify MP4 export, caption processing, signed media, and resumable uploads in CI
- [ ] Add rollback-capable deployment verification
- [ ] Confirm live deployment after Azure credentials are refreshed
