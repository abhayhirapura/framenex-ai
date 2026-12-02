import type { TranscriptSegment } from './providers/stt.js';

type TranscriptEntry = {
  mediaAssetId: string;
  provider: string;
  segments: Pick<TranscriptSegment, 'id' | 'text' | 'startMs' | 'endMs'>[];
};

export function searchTranscriptSegments(query: string, entries: TranscriptEntry[], limit = 20) {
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

const semanticLimit = 96;

export function searchWithLocalEmbeddings(query: string, entries: TranscriptEntry[]) {
  const groups = entries.filter(({ provider }) => ['groq_whisper', 'openai_whisper', 'local_whisper'].includes(provider))
    .map(({ mediaAssetId, provider, segments }) => segments
      .filter((segment) => typeof segment.text === 'string' && segment.text.trim() && Number.isFinite(segment.startMs) &&
        Number.isFinite(segment.endMs) && segment.startMs >= 0 && segment.endMs > segment.startMs)
      .map((segment) => ({ ...segment, mediaAssetId, provider })));
  return rankWithLocalEmbeddings(query, groups, ({ text }) => text);
}

export async function rankWithLocalEmbeddings<T>(query: string, groups: readonly (readonly T[])[], toText: (candidate: T) => string) {
  const model = process.env.FRAMENEX_EMBEDDING_MODEL?.trim();
  const address = process.env.FRAMENEX_EMBEDDING_URL?.trim();
  if (!model || !address || /cloud/i.test(model)) return null;
  try {
    const origin = new URL(address);
    if (!['http:', 'https:'].includes(origin.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname) ||
      origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') return null;
    const candidates: T[] = [];
    for (let index = 0; candidates.length < semanticLimit; index++) {
      let found = false;
      for (const group of groups) {
        const candidate = group[index];
        if (!candidate) continue;
        found = true;
        candidates.push(candidate);
        if (candidates.length === semanticLimit) break;
      }
      if (!found) break;
    }
    if (candidates.length === 0) return { model, candidateCount: 0, results: [] };
    const input = [query.slice(0, 300), ...candidates.map((candidate) => toText(candidate).slice(0, 750))];
    const response = await fetch(new URL('/api/embed', origin), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, input, truncate: true }),
    });
    if (!response.ok) return null;
    const payload = await response.json() as { embeddings?: unknown[] };
    if (!Array.isArray(payload.embeddings) || payload.embeddings.length !== input.length) return null;
    const vectors: number[][] = [];
    for (const vector of payload.embeddings) {
      if (!Array.isArray(vector) || vector.length < 1 || vector.length > 4096 ||
        (vectors.length && vector.length !== vectors[0].length) ||
        vector.some((value) => typeof value !== 'number' || !Number.isFinite(value))) return null;
      const norm = Math.hypot(...vector);
      if (!Number.isFinite(norm) || norm <= 0) return null;
      vectors.push(vector.map((value) => value / norm));
    }
    const [queryVector, ...segmentVectors] = vectors;
    const results = candidates.map((segment, index) => ({
      ...segment,
      similarity: segmentVectors[index].reduce((sum, value, dimension) => sum + value * queryVector[dimension], 0),
    })).sort((a, b) => b.similarity - a.similarity).slice(0, 20);
    return { model, candidateCount: candidates.length, results };
  } catch {
    return null;
  }
}
