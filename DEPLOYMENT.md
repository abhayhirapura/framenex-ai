# FrameNex AI — Deployment Guide

## 1. Local Development (Apple Silicon MacBook Air M1)
Prerequisites:
- Node.js `>= 20`
- MongoDB `7.x` listening on `127.0.0.1:27017`
- Redis `>= 7` listening on `127.0.0.1:6379`
- FFmpeg & FFprobe (`brew install ffmpeg` provides `h264_videotoolbox` hardware encoding)

Steps:
1. Copy `.env.example` to `.env` and set a strong `JWT_SECRET`.
2. Run `npm install && npm run build`.
3. Run `npm run dev` (starts `apps/api` on `:4000`, `apps/worker`, and `apps/web` on `:3000`).

## 2. Docker Compose Deployment
`infrastructure/docker-compose.yml` defines `mongodb`, `redis`, `api`, `worker`, and `web`.
Note: In Linux Docker containers, set `VIDEO_ENCODER=libx264` (already configured in `docker-compose.yml`) since Apple `h264_videotoolbox` is macOS-only.

### Reverse proxy and timeout recovery

The application services intentionally bind to loopback in Compose. Public traffic must terminate at a host reverse proxy; otherwise an Azure public IP or DNS name will time out even when the containers are healthy. Install Nginx on the VM and copy `infrastructure/nginx/framenex.conf` to `/etc/nginx/conf.d/framenex.conf`, then run `nginx -t && systemctl reload nginx`.

The proxy forwards `/api/*`, `/livez`, `/readyz`, and Socket.IO upgrades to the API, and all other routes to Next.js. Open only ports 80/443 in the Azure NSG and host firewall. Verify the stack with `sh infrastructure/framenex-healthcheck.sh` from the VM and then check the public hostname. Do not expose MongoDB or Redis.

For HTTPS, add the certificate-managed `listen 443 ssl` block to the same server configuration and redirect port 80 to HTTPS. Set `CORS_ORIGIN` to the exact public web origin and rebuild the web image with `NEXT_PUBLIC_API_URL` set to the public API origin.

### Private S3 export storage

Set `STORAGE_DRIVER=s3`, `AWS_REGION` and `S3_EXPORT_BUCKET` on both API and render worker. The AWS SDK uses its standard credential chain. Scope credentials to the private export prefix and grant multipart upload, download and cleanup permissions. For an S3-compatible service, set `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE` when required. Production endpoints require HTTPS. Keep the bucket private and configure expiry for incomplete multipart uploads. Existing local exports and source media continue using the shared filesystem. Live bucket integration has not been executed.

Set `S3_SOURCE_BUCKET` on the API and render workers to enable private storage of new validated originals. The backend requires conditional PutObject, SHA-256 checksum support, GetObject with byte ranges, and DeleteObject. Keep the local source copy for ingest and analysis. Multi-host render workers can stage cloud originals directly. Generated and legacy files still require a shared filesystem.

Cloud ingest uses the source bucket for private `proxies/` and `thumbnails/` objects. Include those prefixes in the ingest worker’s upload and cleanup access and the API’s read access. Generated assets and legacy derivatives retain filesystem behavior.

### Legacy source migration

The compiled utility `apps/api/dist/scripts/migrateSourceStorage.js` defaults to a read-only scan. It accepts `--limit=100` and an optional `--after=<lastId>` cursor. With source storage configured, `--apply` conditionally copies verified originals and generated assets, updates their storage metadata, and retains local files. The source-bucket policy must allow the private `generated/` prefix along with `originals/`, `proxies/`, and `thumbnails/`. The migration has not been run against a live database or bucket.

The web image reads `NEXT_PUBLIC_API_URL` as a build argument. Set it to the browser-reachable API URL before building with Compose. Rebuild the web image after changing this URL. The Compose default is `http://localhost:4000` for a browser running on the same host.

### Single-host release configuration

Compose starts the API and worker in production mode and requires a strong, unique `JWT_SECRET` in the root `.env`. Images install dependencies from the committed lockfile. All published ports bind to loopback. Put a TLS reverse proxy in front of the web and API ports for public access, and forward WebSocket upgrades to the API. Set `CORS_ORIGIN` to the public web origin and `NEXT_PUBLIC_API_URL` to the public HTTPS API origin before building. Preserve and back up the MongoDB and media volumes.

Container configuration has been statically checked. Container startup, proxy configuration and public HTTPS require a deployment environment.

### Verified release deployment and rollback

### Inspecting an existing VM before first bootstrap

If the VM already serves FrameNex but has no checkout at the default path, run the read-only topology inspector before deploying:

```sh
cd /Users/arjunsinghrajawat/Documents/Codex/2026-12-26/listen-x20-2/work/framenex-ai
AZURE_RESOURCE_GROUP=framenex-eastasia-pilot AZURE_VM_NAME=framenex-arm \
  sh scripts/inspect-azure-production.sh
```

It reports running container images, Compose project labels and working directories, mount destinations, reverse-proxy configuration paths, systemd services, listeners, and candidate Compose files. It intentionally does not print environment values or secret-file contents. Use the reported Compose project and working directory for the first bootstrap so existing volumes and certificates remain attached to the same production stack.

The repository now includes a conservative VM release transaction:

```sh
az login
AZURE_RESOURCE_GROUP=<existing-resource-group> \
AZURE_VM_NAME=<existing-vm-name> \
FRAMENEX_RELEASE_REF=main \
sh scripts/deploy-azure.sh
```

`scripts/deploy-azure.sh` invokes `infrastructure/deploy-on-vm.sh` through Azure Run Command. The VM script refuses a dirty checkout, records the current commit, fetches the requested ref, rebuilds Compose, checks both `/livez` and `/readyz`, and restores the previous commit plus Compose services if health verification fails. It emits `FRAMENEX_DEPLOYMENT_SUCCESS` only after health verification; the MacBook wrapper treats any Run Command response without that marker as a failed deployment, even if Azure reports the Run Command provisioning operation as succeeded. The wrapper first uses `FRAMENEX_APP_DIR` (default `/opt/framenex-ai`) and then discovers an existing checkout under `/srv`, `/var/www`, `/root`, or `/home/*`; it never creates or overwrites an unknown directory. It does not create resources, change NSG rules, or handle secrets. The target VM must already have Git, Docker Compose, the repository checkout, and the required `.env` in place.

### GitHub Actions deployment

`.github/workflows/deploy.yml` runs after successful pushes to `main` or manually through `workflow_dispatch`. Set the repository variable `AZURE_DEPLOYMENT_ENABLED=true` only after configuring these secrets for the authorized existing Azure target:

- `AZURE_CREDENTIALS`: the JSON service-principal credential accepted by `azure/login`.
- `AZURE_RESOURCE_GROUP` and `AZURE_VM_NAME`: the existing VM target.
- Optional `FRAMENEX_APP_DIR` and `FRAMENEX_HEALTH_URL` if the defaults do not match the VM.

When those required secrets are absent, the workflow reports a skipped deployment configuration and performs no Azure action. No credentials belong in the repository. The current execution environment remains blocked from live recovery until an operator completes `az login` or configures the approved GitHub secrets.

### Free-tier pilot

The best fit identified for the current stack is one OCI Always Free Ampere A1 VM running Compose, subject to home-region capacity. OCI currently lists 1,500 OCPU-hours and 9,000 GB-hours per month on A1, equivalent to 2 OCPUs and 12 GB of RAM for a free tenancy. Boot and data volumes share a 200 GB Always Free block-volume allowance. Idle instances can be reclaimed. Keep resource selections within the Always Free limits and retain backups independent of the VM. [OCI Always Free limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

Use one worker slot initially (`WORKER_CONCURRENCY=1`), a modest upload cap, and local persistent storage. Size the pilot for short clips and low concurrency. Set `NODE_ENV=production` through Compose, generate the JWT secret on the host, and configure the HTTPS frontend and API origins before building. Allow public traffic to reach only the HTTPS reverse proxy. Configure its request size and timeouts to match the upload policy, and enable WebSocket upgrades. Verify startup, cross-account access, byte ranges, uploads, worker exports and browser editor persistence on the target before inviting users. Validate arm64 image startup and FFmpeg codec support on the target host.

Render's free web services use ephemeral storage and sleep after inactivity, so they are unsuitable for the full current stack's persistent media and continuously available job processing. [Render free service limits](https://render.com/docs/free)
