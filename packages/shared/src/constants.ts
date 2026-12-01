export const TICKS_PER_SECOND = 30_000;

export function secondsToTicks(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) return 0;
  return Math.round(seconds * TICKS_PER_SECOND);
}

export function ticksToSeconds(ticks: number): number {
  return ticks / TICKS_PER_SECOND;
}

export function msToTicks(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.round((ms / 1000) * TICKS_PER_SECOND);
}

export function ticksToMs(ticks: number): number {
  return Math.round((ticks / TICKS_PER_SECOND) * 1000);
}

export function formatTicksToTimecode(ticks: number, fps = 30): string {
  const safeTicks = Math.max(0, ticks);
  const totalSeconds = Math.floor(safeTicks / TICKS_PER_SECOND);
  const remainderTicks = safeTicks % TICKS_PER_SECOND;
  const frames = Math.floor((remainderTicks / TICKS_PER_SECOND) * fps);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}:${pad(frames)}`;
}

export const ASPECT_RATIOS = {
  '16:9': { label: '16:9 Landscape (YouTube)', width: 1920, height: 1080 },
  '9:16': { label: '9:16 Vertical (Shorts / Reels)', width: 1080, height: 1920 },
  '1:1': { label: '1:1 Square (Feed)', width: 1080, height: 1080 },
  '4:5': { label: '4:5 Portrait (Instagram)', width: 1080, height: 1350 },
  '21:9': { label: '21:9 CinemaScope', width: 2560, height: 1080 },
} as const;

export type AspectRatioKey = keyof typeof ASPECT_RATIOS;

export const EXPORT_RESOLUTIONS = {
  '480p': { label: '480p SD', shortEdge: 480 },
  '720p': { label: '720p HD', shortEdge: 720 },
  '1080p': { label: '1080p Full HD', shortEdge: 1080 },
  '1440p': { label: '1440p QHD', shortEdge: 1440 },
  '4k': { label: '4K UHD', shortEdge: 2160 },
} as const;

export type ExportResolutionKey = keyof typeof EXPORT_RESOLUTIONS;

export function getDimensionsForExport(
  aspectRatio: AspectRatioKey,
  resolution: ExportResolutionKey
): { width: number; height: number } {
  const shortEdge = EXPORT_RESOLUTIONS[resolution].shortEdge;
  const [rw, rh] = aspectRatio.split(':').map(Number);
  if (rw >= rh) {
    const height = shortEdge;
    const width = Math.round((height * rw) / rh / 2) * 2;
    return { width, height };
  }
  const width = shortEdge;
  const height = Math.round((width * rh) / rw / 2) * 2;
  return { width, height };
}

export const COLOR_PRESETS = {
  none: { label: 'Original', brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 },
  cinematic: { label: 'Cinematic Teal & Amber', brightness: -0.02, contrast: 1.15, saturation: 1.08, warmth: 0.1, vignette: 0.25 },
  vibrant: { label: 'Creator Vibrant', brightness: 0.03, contrast: 1.1, saturation: 1.25, warmth: 0.05, vignette: 0 },
  moody: { label: 'Moody Noir', brightness: -0.06, contrast: 1.25, saturation: 0.72, warmth: -0.08, vignette: 0.35 },
  documentary: { label: 'Clean Documentary', brightness: 0.01, contrast: 1.06, saturation: 0.96, warmth: 0, vignette: 0.08 },
  warm_film: { label: 'Warm Film', brightness: 0.02, contrast: 1.08, saturation: 1.04, warmth: 0.18, vignette: 0.18 },
} as const;

export type ColorPresetKey = keyof typeof COLOR_PRESETS;
