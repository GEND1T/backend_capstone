import { extname } from 'node:path';
import { PDFParse } from 'pdf-parse';

/**
 * Extracts plain text from a supported knowledge document buffer.
 * Supports .pdf, .json, .md/.markdown, and .txt.
 */
export async function extractText(buffer: Buffer, fileName: string): Promise<string> {
  const ext = extname(fileName).toLowerCase();
  switch (ext) {
    case '.pdf':
      return extractPdfText(buffer);
    case '.json':
      return extractJsonText(buffer);
    case '.md':
    case '.markdown':
    case '.txt':
      return normalizeText(buffer.toString('utf8'));
    default:
      throw new Error(`Format file tidak didukung: ${ext || '(tanpa ekstensi)'}`);
  }
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return normalizeText(result.text);
  } finally {
    await parser.destroy();
  }
}

export function extractJsonText(buffer: Buffer): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('File JSON tidak valid');
  }

  const parts: string[] = [];
  collectStrings(parsed, parts);
  return normalizeText(parts.join('\n'));
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed) {
      out.push(trimmed);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectStrings(item, out);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) {
      collectStrings(item, out);
    }
  }
}

function normalizeText(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
}
