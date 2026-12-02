import type { TranscriptSegment } from './providers/stt.js';

type Entry = {
  mediaAssetId: string;
  provider: string;
  segments: (Pick<TranscriptSegment, 'id' | 'text' | 'startMs' | 'endMs'> & { words?: TranscriptSegment['words'] })[];
};

const tokenize = (text: string) => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
const fillers = new Set(['um', 'uh', 'umm', 'uhh', 'erm', 'hmm', 'अं', 'उम्']);

export function detectEditorialInsights(entries: Entry[]) {
  const utterances = entries.filter(({ provider }) =>
    ['groq_whisper', 'openai_whisper', 'local_whisper'].includes(provider)
  ).flatMap(({ mediaAssetId, segments }) => segments.slice(0, 30).flatMap((segment) => {
    if (typeof segment.text !== 'string' || !Number.isFinite(segment.startMs) ||
        !Number.isFinite(segment.endMs) || segment.startMs < 0 || segment.endMs <= segment.startMs) return [];
    const tokens = tokenize(segment.text.slice(0, 750));
    return [{ ...segment, mediaAssetId, tokens }];
  })).slice(0, 180);

  const fillerCandidates = utterances.flatMap(({ mediaAssetId, id, startMs, endMs, words }) =>
    (words ?? []).flatMap((word) => {
      if (typeof word.word !== 'string') return [];
      const [token, extra] = tokenize(word.word);
      if (!token || extra || !fillers.has(token) || !Number.isFinite(word.startMs) ||
          !Number.isFinite(word.endMs) || word.startMs < startMs || word.endMs > endMs ||
          word.endMs <= word.startMs || word.endMs - word.startMs > 1200) return [];
      return [{ mediaAssetId, segmentId: id, startMs: word.startMs, endMs: word.endMs, text: word.word.trim() }];
    })
  ).slice(0, 50);

  const takes = utterances.filter(({ tokens }) => tokens.length >= 5).map((take) =>
    ({ ...take, vocabulary: new Set(take.tokens) }));
  const reference = ({ mediaAssetId, id, startMs, endMs, text }: (typeof takes)[number]) =>
    ({ mediaAssetId, segmentId: id, startMs, endMs, text: text.slice(0, 750) });
  const repeatedTakes = [];
  const grouped = new Set<number>();
  for (let index = 0; index < takes.length && repeatedTakes.length < 15; index++) {
    if (grouped.has(index)) continue;
    const first = takes[index];
    const group = [first];
    for (let next = index + 1; next < takes.length && group.length < 8; next++) {
      if (grouped.has(next)) continue;
      const other = takes[next];
      if (first.mediaAssetId === other.mediaAssetId && first.endMs > other.startMs && other.endMs > first.startMs) continue;
      const common = [...other.vocabulary].filter((token) => first.vocabulary.has(token)).length;
      const similarity = common / (first.vocabulary.size + other.vocabulary.size - common);
      if (similarity < 0.82 || Math.min(first.tokens.length, other.tokens.length) / Math.max(first.tokens.length, other.tokens.length) < 0.8) continue;
      grouped.add(next);
      group.push(other);
    }
    if (group.length < 2) continue;
    const byFiller = (take: typeof first) => take.tokens.filter((token) => fillers.has(token)).length;
    const ranked = [...group].sort((a, b) => byFiller(a) - byFiller(b) || b.tokens.length - a.tokens.length);
    const preferred = ranked[0];
    const runnerUp = ranked[1];
    repeatedTakes.push({
      takes: group.map(reference),
      preferred: byFiller(preferred) < byFiller(runnerUp) ? reference(preferred) : null,
      criterion: 'fewer_repeated_fillers' as const,
    });
  }
  return { fillerCandidates, repeatedTakes, analyzedSegmentCount: utterances.length };
}
