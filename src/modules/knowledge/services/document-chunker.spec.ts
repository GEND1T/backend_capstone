import { describe, expect, it } from 'vitest';
import { chunkDocument } from './document-chunker.js';

const SAMPLE_MARKDOWN = `# Spesifikasi Mobil: Toyota Avanza 1.3 G MT (2013)

## 1. Identitas Mobil - Toyota Avanza 1.3 G MT (2013)

| Keterangan     | Detail                      |
|----------------|----------------------------|
| Merek          | Toyota                     |
| Model          | Avanza                     |
| Tahun Produksi | 2013                       |
| Varian         | 1.3 G MT                   |

---

## 2. Spesifikasi Teknis - Toyota Avanza 1.3 G MT (2013)

| Spesifikasi                | Detail                        |
|----------------------------|------------------------------|
| Tipe Mesin                 | K3-VE, 4 Silinder, DOHC VVT-i|
| Kapasitas Tangki BBM       | 45 liter                     |

---

# Glosarium Istilah Teknis

| Istilah | Penjelasan |
|---------|------------|
| DOHC    | Double Overhead Camshaft |
| ***ABS*** | Anti-lock Braking System |
`;

describe('chunkDocument', () => {
  it('splits vehicle markdown with identity metadata and repeated headings', () => {
    const chunks = chunkDocument(SAMPLE_MARKDOWN, 'kb_spesifikasi_mobil.md', {
      source: 'kb_spesifikasi_mobil.md',
    });

    expect(chunks.length).toBeGreaterThanOrEqual(4);
    const technical = chunks.find(
      (chunk) =>
        chunk.metadata.sub_bagian ===
        '2. Spesifikasi Teknis - Toyota Avanza 1.3 G MT (2013)',
    );
    expect(technical?.content).toContain('# Spesifikasi Mobil: Toyota Avanza 1.3 G MT (2013)');
    expect(technical?.content).toContain('## 2. Spesifikasi Teknis');
    expect(technical?.content).toContain('Kapasitas Tangki BBM');
    expect(technical?.metadata).toMatchObject({
      judul_utama: 'Spesifikasi Mobil: Toyota Avanza 1.3 G MT (2013)',
      merek: 'Toyota',
      model: 'Avanza',
      tahun: '2013',
      varian: '1.3 G MT',
      source: 'kb_spesifikasi_mobil.md',
    });
  });

  it('creates one glossary chunk per term', () => {
    const chunks = chunkDocument(SAMPLE_MARKDOWN, 'kb_spesifikasi_mobil.md');
    const glossary = chunks.filter(
      (chunk) => chunk.metadata.judul_utama === 'Glosarium Istilah Teknis',
    );

    expect(glossary).toHaveLength(2);
    expect(glossary[0].metadata.istilah).toBe('DOHC');
    expect(glossary[0].content).toBe(
      'Istilah: DOHC\nApa itu DOHC? DOHC adalah Double Overhead Camshaft',
    );
    expect(glossary[1].metadata.istilah).toBe('ABS');
    expect(glossary[1].content).toContain('ABS adalah Anti-lock Braking System');
  });

  it('falls back to generic chunking for non-markdown and markdown without headings', () => {
    const raw = 'a'.repeat(1500);
    const textChunks = chunkDocument(raw, 'notes.txt', { tag: 'x' });
    expect(textChunks.length).toBeGreaterThan(1);
    expect(textChunks[0].metadata).toEqual({ tag: 'x' });

    const plainMd = chunkDocument('isi biasa tanpa heading', 'plain.md', {
      source: 'plain.md',
    });
    expect(plainMd).toEqual([
      { content: 'isi biasa tanpa heading', metadata: { source: 'plain.md' } },
    ]);
  });
});
