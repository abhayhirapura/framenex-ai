type Range = { startMs: number; endMs: number };

const terms = (text: string) => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

export function selectHighlights(options: {
  source: Range;
  durationMs: number;
  count: number;
  speech: (Range & { text?: string })[];
  topic?: string;
  sceneCutsMs: number[];
}) {
  const { startMs, endMs } = options.source;
  if (endMs <= startMs || options.durationMs <= 0 || options.count < 1) return [];
  const durationMs = Math.min(endMs - startMs, options.durationMs);
  const lastStart = endMs - durationMs;
  const inside = (time: number) => Number.isFinite(time) && time >= startMs && time < endMs;
  const speech = options.speech.filter((span) => span.startMs < endMs && span.endMs > startMs && span.endMs > span.startMs).slice(0, 1000);
  const cuts = options.sceneCutsMs.filter(inside).slice(0, 500);
  const clamp = (time: number) => Math.max(startMs, Math.min(lastStart, Math.round(time)));
  const candidates = [...new Set([
    ...Array.from({ length: options.count }, (_, index) => clamp(startMs + (lastStart - startMs) * index / Math.max(1, options.count - 1))),
    ...speech.map((span) => clamp(span.startMs - 250)),
    ...cuts.map(clamp),
  ])];
  const topicTerms = [...new Set(terms(options.topic ?? ''))].slice(0, 20);
  const ranked = candidates.map((start) => {
    const end = start + durationMs;
    const speechMs = speech.reduce((total, span) => total + Math.max(0, Math.min(end, span.endMs) - Math.max(start, span.startMs)), 0);
    const beginsNearSpeech = speech.some((span) => span.startMs >= start && span.startMs - start <= 1000);
    const startsNearCut = cuts.some((cut) => Math.abs(cut - start) <= 500);
    const spokenTerms = topicTerms.length ? new Set(speech
      .filter((span) => span.startMs < end && span.endMs > start)
      .flatMap((span) => terms(span.text?.slice(0, 500) ?? ''))) : new Set<string>();
    const topicMatches = topicTerms.filter((token) => spokenTerms.has(token)).length;
    return { startMs: start, durationMs, score: Math.min(1, speechMs / durationMs) * 3 +
      Number(beginsNearSpeech) + Number(startsNearCut) + (topicTerms.length ? 5 * topicMatches / topicTerms.length : 0),
      beginsNearSpeech, startsNearCut, ...(topicTerms.length ? { topicMatches } : {}) };
  }).sort((a, b) => b.score - a.score || a.startMs - b.startMs);
  const selected: typeof ranked = [];
  for (const candidate of ranked) {
    if (selected.some((other) => Math.abs(other.startMs - candidate.startMs) < durationMs * 0.6)) continue;
    selected.push(candidate);
    if (selected.length === options.count) break;
  }
  return selected;
}

export function selectProjectHighlights(
  sources: (Omit<Parameters<typeof selectHighlights>[0], 'durationMs' | 'count' | 'topic'> &
    { clipId: string; mediaAssetId: string })[],
  settings: Pick<Parameters<typeof selectHighlights>[0], 'durationMs' | 'count' | 'topic'>,
) {
  const candidates = sources.flatMap((entry) =>
    selectHighlights({ ...entry, ...settings }).map((window) => ({
      ...window, clipId: entry.clipId, mediaAssetId: entry.mediaAssetId,
    })),
  ).sort((a, b) => b.score - a.score || b.durationMs - a.durationMs);
  const selected: typeof candidates = [];
  for (const candidate of candidates) {
    if (selected.some((prior) => {
      if (prior.mediaAssetId !== candidate.mediaAssetId) return false;
      const overlap = Math.min(prior.startMs + prior.durationMs, candidate.startMs + candidate.durationMs) -
        Math.max(prior.startMs, candidate.startMs);
      return overlap > 0.4 * Math.min(prior.durationMs, candidate.durationMs);
    })) continue;
    selected.push(candidate);
    if (selected.length === settings.count) break;
  }
  return selected;
}
