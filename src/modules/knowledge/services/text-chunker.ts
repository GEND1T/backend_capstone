export interface ChunkTextOptions {
  chunkSize?: number;
  chunkOverlap?: number;
}

/**
 * Splits text into overlapping chunks, respecting paragraph/sentence boundaries
 * where possible and hard-splitting long unbroken runs.
 */
export function chunkText(text: string, options: ChunkTextOptions = {}): string[] {
  const chunkSize = options.chunkSize ?? 1000;
  const chunkOverlap = options.chunkOverlap ?? 150;
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
    throw new Error('chunkSize must be a positive integer');
  }
  if (!Number.isInteger(chunkOverlap) || chunkOverlap < 0) {
    throw new Error('chunkOverlap must be a non-negative integer');
  }

  const overlap = Math.min(chunkOverlap, Math.floor(chunkSize / 2));
  const normalized = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!normalized) {
    return [];
  }

  const segments = segmentText(normalized, chunkSize);
  const chunks: string[] = [];
  let current = '';

  for (const segment of segments) {
    if (!current) {
      current = segment;
      continue;
    }

    const candidate = `${current}\n${segment}`;
    if (candidate.length <= chunkSize) {
      current = candidate;
      continue;
    }

    const emitted = current.trim();
    if (emitted) {
      chunks.push(emitted);
    }

    let prefix = overlap > 0 ? emitted.slice(-overlap) : '';
    if (prefix && prefix.length + 1 + segment.length > chunkSize) {
      prefix = '';
    }
    current = prefix ? `${prefix}\n${segment}` : segment;
  }

  const last = current.trim();
  if (last) {
    chunks.push(last);
  }
  return chunks;
}

function segmentText(normalized: string, chunkSize: number): string[] {
  const segments: string[] = [];

  for (const rawParagraph of normalized.split(/\n{2,}/)) {
    const paragraph = rawParagraph.trim();
    if (!paragraph) {
      continue;
    }
    if (paragraph.length <= chunkSize) {
      segments.push(paragraph);
      continue;
    }

    const sentences = paragraph
      .split(/(?<=[.!?])\s+/)
      .map((sentence) => sentence.trim())
      .filter(Boolean);
    for (const sentence of sentences) {
      if (sentence.length <= chunkSize) {
        segments.push(sentence);
        continue;
      }
      for (let start = 0; start < sentence.length; start += chunkSize) {
        segments.push(sentence.slice(start, start + chunkSize));
      }
    }
  }

  return segments;
}
