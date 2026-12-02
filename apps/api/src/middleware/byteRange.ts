export interface ByteRange {
  start: number;
  end: number;
}

/** Normalize a single RFC byte range to inclusive offsets. */
export function parseByteRange(header: string, size: number): ByteRange | null {
  if (!Number.isSafeInteger(size) || size <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const [, first, last] = match;
  if (first && !Number.isSafeInteger(Number(first))) return null;
  if (last && !Number.isSafeInteger(Number(last))) return null;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(size - 1, Number(last)) : size - 1;
  return start < size && end >= start ? { start, end } : null;
}
