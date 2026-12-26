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
- [x] Dedicated upgrade branch and pull request created

## In progress

- [ ] Merge PR #1 after required CI completes
- [ ] Dashboard project thumbnail persistence and visual cards
- [ ] Browser-driven responsive UI review
- [ ] Resolve or explicitly document the `libass` test dependency
- [ ] Add verified automatic deployment workflow for an authorized Azure target

## Remaining product acceptance

- [ ] Exercise authenticated upload, editing, AI, persistence, and export against MongoDB/Redis/FFmpeg
- [ ] Verify every major editor control with Playwright
- [ ] Verify actual MP4/WebM exports and caption sidecar downloads
- [ ] Add rollback-capable deployment verification
- [ ] Confirm live deployment after Azure credentials are refreshed
