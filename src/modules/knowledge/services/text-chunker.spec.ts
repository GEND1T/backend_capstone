import { describe, expect, it } from 'vitest';
import { chunkText } from './text-chunker.js';

describe('chunkText', () => {
  it('returns an empty array for blank input', () => {
    expect(chunkText('   \n\n \t ')).toEqual([]);
  });

  it('returns a single chunk for short text', () => {
    expect(chunkText('Halo dunia')).toEqual(['Halo dunia']);
  });

  it('splits long text into chunks within chunkSize and keeps overlap', () => {
    const sentence = 'Ini adalah kalimat uji untuk pengujian chunking dokumen pengetahuan.';
    const text = Array.from({ length: 40 }, (_, i) => `Paragraf ${i}: ${sentence}`).join('\n\n');

    const chunks = chunkText(text, { chunkSize: 240, chunkOverlap: 60 });

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(240);
    }

    const pairs = chunks.slice(1).map((current, index) => ({
      previous: chunks[index],
      current,
    }));
    expect(
      pairs.some(({ previous, current }) => current.startsWith(previous.slice(-60))),
    ).toBe(true);
  });

  it('hard-splits an unbroken run longer than chunkSize', () => {
    const token = 'x'.repeat(2500);
    const chunks = chunkText(token, { chunkSize: 1000, chunkOverlap: 150 });

    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toBe(token.slice(0, 1000));
    expect(chunks[1]).toBe(token.slice(1000, 2000));
    expect(chunks[2].endsWith(token.slice(2000))).toBe(true);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(1000);
    }
  });

  it('rejects invalid options', () => {
    expect(() => chunkText('abc', { chunkSize: 0 })).toThrow();
    expect(() => chunkText('abc', { chunkOverlap: -1 })).toThrow();
  });
});
