import { describe, expect, it } from 'vitest';
import { extractJsonText, extractText } from './text-extractor.js';

describe('text-extractor', () => {
  it('reads markdown/text and normalizes BOM + CRLF', async () => {
    const content = await extractText(Buffer.from('\uFEFF# Judul\r\nIsi dokumen\r\n'), 'doc.md');
    expect(content).toBe('# Judul\nIsi dokumen');
  });

  it('collects nested string values from JSON', () => {
    const json = JSON.stringify({
      title: 'P0171',
      cause: ['Lean fuel mixture', { detail: 'Vacuum leak' }],
      count: 3,
    });
    const content = extractJsonText(Buffer.from(json, 'utf8'));
    expect(content).toBe('P0171\nLean fuel mixture\nVacuum leak');
  });

  it('throws on invalid JSON', () => {
    expect(() => extractJsonText(Buffer.from('{invalid', 'utf8'))).toThrow('JSON tidak valid');
  });

  it('throws on unsupported extensions', async () => {
    await expect(extractText(Buffer.from('abc'), 'file.docx')).rejects.toThrow(
      'Format file tidak didukung',
    );
  });
});
