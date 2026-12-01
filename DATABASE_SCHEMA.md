# FrameNex AI — Database Schema Design (MongoDB / Mongoose)

All large binary media files (originals, proxies, thumbnails, rendered exports) live in object storage (`local` or `S3`). MongoDB stores metadata, validated references, timeline documents, version snapshots, and job/audit records.

## Collections & Core Fields

1. **users**
   - `_id`, `email` (unique index), `passwordHash` (argon2/scrypt, omitted from JSON), `clerkId` (sparse unique index), `name`, `role` (`user | admin`), `avatarUrl`
   - `onboarding`: `{ completed, skipped, videoTypes[], experienceLevel, platforms[], preferredLanguage, preferredStyle }`
   - `aiMemory`: `{ preferredFont, preferredCaptionColor, preferredMusicStyle, preferredPacing, customNotes[] }`
   - `storageQuotaBytes`, `storageUsedBytes`, `createdAt`, `updatedAt`

2. **workspaces**
   - `_id`, `name`, `slug` (unique), `ownerId` (indexed), `members`: `[{ userId, role: 'owner' | 'editor' | 'viewer', joinedAt }]`

3. **projects**
   - `_id`, `workspaceId` (indexed), `ownerId` (indexed), `title`, `description`, `mode` (e.g. `autopilot`, `manual`, `prompt_to_video`, `shorts`, `podcast`, `product_ad`, `faceless`, `educational`), `aspectRatio` (`16:9 | 9:16 | 1:1 | 4:5 | 21:9`), `fps`, `width`, `height`, `folder`, `tags[]`, `isFavorite`, `trashedAt` (null unless in trash), `thumbnailMediaId`, `activeVersionNumber`, `timeline` (current active `TimelineDocument`), `createdAt`, `updatedAt`
   - Compound indexes: `{ ownerId: 1, trashedAt: 1, updatedAt: -1 }`, `{ workspaceId: 1, updatedAt: -1 }`

4. **media_assets**
   - `_id`, `workspaceId`, `ownerId` (indexed), `projectId` (optional/indexed), `originalFilename`, `storageKey`, `proxyStorageKey`, `thumbnailStorageKey`, `waveformStorageKey`
   - `kind`: `video | audio | image | font | lut`
   - `mimeType`, `sizeBytes`, `sha256` (indexed for duplicate detection), `license`: `{ source: 'user_upload' | 'pexels' | 'pixabay' | 'generated' | 'procedural', attribution, commercialUseAllowed }`
   - `metadata`: `{ durationMs, durationTicks, width, height, fps, videoCodec, audioCodec, sampleRate, channels, hasAudio, hasVideo, bitrate }`
   - `analysis`: `{ status, transcriptId, scenes[], silences[], loudnessLUFS }`
   - `status`: `uploading | processing | ready | failed`

5. **transcripts**
   - `_id`, `mediaAssetId` (unique index), `ownerId`, `language`, `provider`, `segments`: `[{ id, startMs, endMs, text, speaker, words: [{ word, startMs, endMs, confidence }] }]`

6. **timeline_versions**
   - `_id`, `projectId` (indexed), `ownerId`, `versionNumber` (compound unique `{ projectId, versionNumber }`), `label`, `source` (`manual | ai | autosave | restore`), `operationSummary`, `timelineSnapshot`, `createdAt`

7. **ai_conversations**
   - `_id`, `projectId` (indexed), `ownerId`, `title`, `mode` (`suggest | review | autopilot`), `messages`: `[{ id, role: 'user' | 'assistant' | 'system', content, language, proposedOperations[], appliedVersionNumber, checkpointVersionNumber, explanation, createdAt }]`

8. **processing_jobs**
   - `_id`, `bullJobId`, `queueName`, `type` (`ingest | analyze | ai_plan | prompt_video | render | batch_shorts`), `projectId`, `mediaAssetId`, `ownerId` (indexed), `status` (`queued | active | completed | failed | cancelled`), `progress` (0–100), `stage`, `errorMessage`, `attempts`, `payload`, `result`, `startedAt`, `finishedAt`, `createdAt`

9. **render_outputs**
   - `_id`, `projectId` (indexed), `ownerId` (indexed), `jobId`, `format` (`mp4 | webm | mp3 | wav | gif | srt | vtt | json`), `preset`, `resolution`, `aspectRatio`, `storageKey`, `sizeBytes`, `durationMs`, `qaReport`: `{ passed, checks[] }`, `createdAt`

10. **brand_kits** & **templates** & **workflows**
    - Reusable brand colors/fonts/watermarks, project/caption templates, and custom AI workflow definitions.

11. **comments**, **notifications**, **audit_logs**
    - Timestamped project review comments, user notifications, and immutable security/admin audit trail.
