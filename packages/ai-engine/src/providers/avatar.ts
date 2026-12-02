import { createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,120}$/);
const profile = z.object({ id, label: z.string().trim().min(1).max(80), avatarId: id, voiceId: id });
export const AvatarRequestSchema = z.object({
  profileId: id, script: z.string().trim().min(1).max(1500), title: z.string().trim().min(1).max(100),
  consent: z.literal(true),
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:5']).default('16:9'),
  backgroundColor: z.string().regex(/^#[a-fA-F0-9]{6}$/).optional(),
  burnCaptions: z.boolean().default(false),
}).strict();

function configuredProfiles() {
  if (!process.env.HEYGEN_API_KEY || process.env.HEYGEN_GENERATION_ENABLED !== 'true') return [];
  try {
    const profiles = z.array(profile).max(20).parse(JSON.parse(process.env.HEYGEN_AVATAR_PROFILES || '[]'));
    return new Set(profiles.map((entry) => entry.id)).size === profiles.length ? profiles : [];
  } catch { return []; }
}

export function getAvatarProfiles(accountId: string) {
  const accounts = (process.env.HEYGEN_ALLOWED_ACCOUNT_IDS ?? '').split(',').map((entry) => entry.trim());
  if (!accounts.includes(accountId)) return [];
  return configuredProfiles().map(({ id, label }) => ({ id, label }));
}

export async function generateAvatarVideo(
  request: z.infer<typeof AvatarRequestSchema>, accountId: string, jobId: string, path: string,
  progress: (stage: string) => Promise<void>, signal: AbortSignal,
) {
  if (!getAvatarProfiles(accountId).some((entry) => entry.id === request.profileId)) {
    throw new Error('Avatar provider or profile is unavailable');
  }
  const selected = configuredProfiles().find((entry) => entry.id === request.profileId);
  if (!selected) throw new Error('Avatar provider or profile is unavailable');
  const headers = { 'X-Api-Key': process.env.HEYGEN_API_KEY!, 'Content-Type': 'application/json' };
  async function api(route: string, options: RequestInit = {}) {
    const res = await fetch('https://api.heygen.com/v3/videos' + route, {
      ...options, redirect: 'error', headers: { ...headers, ...options.headers },
      signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
    });
    if (!res.ok) throw new Error('Avatar provider request failed (' + res.status + ')');
    return res.json();
  }
  const created = z.object({ data: z.object({ video_id: id }) }).parse(await api('', {
    method: 'POST', headers: { 'Idempotency-Key': jobId }, body: JSON.stringify({
      type: 'avatar', avatar_id: selected.avatarId, voice_id: selected.voiceId,
      title: request.title, script: request.script, output_format: 'mp4',
      aspect_ratio: request.aspectRatio, fit: 'contain',
      ...(request.backgroundColor ? { background: { type: 'color', value: request.backgroundColor } } : {}),
      ...(request.burnCaptions ? { caption: { file_format: 'srt', style: 'default' } } : {}),
    }),
  }));
  let previousStatus: string | undefined;
  for (let attempt = 0; attempt < 150; attempt++) {
    await wait(4000, undefined, { signal });
    const video = z.object({ data: z.object({ status: z.string(), video_url: z.string().nullish() }) }).parse(
      await api('/' + created.data.video_id),
    ).data;
    if (video.status === 'failed' || video.status === 'canceled' || video.status === 'cancelled') {
      throw new Error('Avatar provider could not render the video');
    }
    if (video.status !== 'completed') {
      if (video.status !== previousStatus) {
        previousStatus = video.status;
        await progress(video.status === 'waiting' ? 'Waiting for HeyGen to start' : 'Rendering avatar with HeyGen');
      }
      continue;
    }
    const url = new URL(video.video_url || '');
    if (url.protocol !== 'https:' || url.hostname !== 'files.heygen.ai' || url.port || url.username || url.password) {
      throw new Error('Avatar provider returned an unsupported delivery host');
    }
    await progress('Downloading avatar video');
    const downloadSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
    const res = await fetch(url, { redirect: 'error', signal: downloadSignal });
    const limit = 128 * 1024 * 1024;
    if (!res.ok || !res.body || Number(res.headers.get('content-length')) > limit) {
      await res.body?.cancel();
      throw new Error('Avatar video unavailable or exceeds 128 MiB');
    }
    let bytes = 0;
    const bounded = new Transform({ transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > limit) callback(new Error('Avatar video exceeds 128 MiB'));
      else callback(null, chunk);
    } });
    await pipeline(Readable.from(res.body as unknown as AsyncIterable<Uint8Array>), bounded,
      createWriteStream(path, { flags: 'wx' }), { signal: downloadSignal });
    return;
  }
  throw new Error('Avatar provider generation timed out');
}
