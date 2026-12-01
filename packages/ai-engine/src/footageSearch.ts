import type { TranscriptSegment } from './providers/stt.js';

export function searchTranscriptSegments(query: string, entries: {
  mediaAssetId: string;
  provider: string;
  segments: Pick<TranscriptSegment, 'id' | 'text' | 'startMs' | 'endMs'>[];
}[], limit = 20) {
  const tokenize = (text: string) => (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
  const terms = [...new Set(tokenize(query))].slice(0, 20);
  if (terms.length === 0) return [];

  return entries.flatMap(({ mediaAssetId, provider, segments }) => {
    if (!['groq_whisper', 'openai_whisper', 'local_whisper'].includes(provider)) return [];
    return segments.flatMap((segment) => {
      if (!segment.text || !Number.isFinite(segment.startMs) || !Number.isFinite(segment.endMs) ||
        segment.startMs < 0 || segment.endMs <= segment.startMs) return [];
      const tokens = new Set(tokenize(segment.text.slice(0, 2000)));
      const matchingTerms = terms.filter((term) => tokens.has(term));
      return matchingTerms.length ? [{ ...segment, mediaAssetId, provider, matchingTerms,
        matchedFraction: matchingTerms.length / terms.length }] : [];
    });
  }).sort((a, b) => b.matchedFraction - a.matchedFraction || a.startMs - b.startMs || a.mediaAssetId.localeCompare(b.mediaAssetId))
    .slice(0, limit);
}
