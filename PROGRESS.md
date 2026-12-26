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
- [x] PR #5 mobile landing-header polish, dashboard rename, and fullscreen preview merged into `main`
- [x] Browser acceptance workflow passes against the live CI stack
- [x] Live API, worker, render, upload, AI, and isolation acceptance passes in CI
- [x] Playwright visual audit captured desktop/mobile landing, auth, legal, dashboard, and editor routes
- [x] Visual audit found and fixed narrow mobile landing-header wrapping
- [x] Feature completeness audit classified implemented, provider-dependent, missing, and blocked requirements
- [x] Timeline duplicate-clip operation implemented with ripple behavior and editor control
- [x] Editor workspace visual hierarchy redesign: branded shell, collapsible tool groups, preview/transport surfaces, inspector and timeline styling
- [x] Safe VM deployment transaction with health verification and automatic rollback hooks
- [x] Live public visual/HTTP audit: landing, auth, legal, livez, readyz, and protected-route redirects verified without console or request failures
- [x] Azure wrapper corrected to discover existing VM checkout paths instead of assuming `/opt/framenex-ai`
- [x] Added read-only Azure production topology inspector for existing Docker/artifact deployments
- [x] Azure wrapper now fails locally unless the remote script emits an explicit health-verified success marker
- [x] Native ARM64 systemd deployment implemented for `/opt/framenex` with staged builds, backups, rollback, service checks, and Caddy-preserving health verification
- [x] Native deployment regression tests cover shell syntax, missing target configuration, revision pinning, and rollback safeguards

## In progress

- [ ] Complete visual review of authenticated dashboard/editor with live data (CI coverage expanded for redesigned shell, duplicate action, and save status)
- [x] Explicitly document the optional local `libass` test dependency
- [ ] Verify native automatic deployment workflow against an authorized Azure target

## Remaining product acceptance

- [x] Exercise authenticated upload, editing, AI, persistence, and export against MongoDB/Redis/FFmpeg in CI
- [ ] Verify every major editor control with Playwright (rename, fullscreen, and duplicate engine coverage added; remaining controls open)
- [x] Verify MP4 export, caption processing, signed media, and resumable uploads in CI
- [x] Add rollback-capable native deployment verification
- [ ] Confirm live deployment of latest main after the local Azure deployment command is executed
- [x] Identify the actual VM native Node/systemd/Caddy layout before deployment bootstrap
- [ ] Configure approved Azure/GitHub credentials if automatic push-to-VM deployment is desired (external operator action; no resources created)
