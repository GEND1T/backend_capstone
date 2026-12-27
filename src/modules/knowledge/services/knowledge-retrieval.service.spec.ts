import type { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../core/prisma/prisma.service.js';
import type { EmbeddingService } from './embedding.service.js';
import {
  KnowledgeRetrievalService,
  matchVehicles,
  type VehicleMeta,
} from './knowledge-retrieval.service.js';

const VEHICLES: VehicleMeta[] = [
  { merek: 'Toyota', model: 'Avanza', tahun: '2013' },
  { merek: 'Toyota', model: 'Avanza', tahun: '2023' },
  { merek: 'Toyota', model: 'Kijang Innova', tahun: '2023' },
];

function makeConfig(values: Record<string, string | undefined> = {}): ConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

describe('matchVehicles', () => {
  it('matches model names, light typos, and filters by mentioned year', () => {
    expect(matchVehicles('ground clearance inniva 2023', VEHICLES)).toEqual([
      { merek: 'Toyota', model: 'Kijang Innova', tahun: '2023' },
    ]);
    expect(matchVehicles('Avanza', VEHICLES)).toEqual([
      { merek: 'Toyota', model: 'Avanza', tahun: '2013' },
      { merek: 'Toyota', model: 'Avanza', tahun: '2023' },
    ]);
    expect(matchVehicles('Avanza 2024', VEHICLES)).toEqual([]);
    expect(matchVehicles(undefined, VEHICLES)).toEqual([]);
  });
});

describe('KnowledgeRetrievalService', () => {
  const prismaMock = {
    $queryRaw: vi.fn(),
  };
  const embeddingMock = {
    embedQuery: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function createService(values: Record<string, string> = {}) {
    return new KnowledgeRetrievalService(
      prismaMock as unknown as PrismaService,
      makeConfig(values),
      embeddingMock as unknown as EmbeddingService,
    );
  }

  it('embeds enriched query and maps retrieved rows', async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce(VEHICLES)
      .mockResolvedValueOnce([{ istilah: 'DOHC' }])
      .mockResolvedValueOnce([
        {
          id: 'chunk-1',
          documentId: 'doc-1',
          content: '# Spesifikasi\nKapasitas tangki 43 liter',
          metadata: { judul_utama: 'Toyota Avanza 2023', model: 'Avanza', tahun: '2023' },
          documentTitle: 'Kumpulan Spesifikasi Mobil',
          fileName: 'kb_spesifikasi_mobil.md',
          score: '0.9123',
        },
      ]);
    embeddingMock.embedQuery.mockResolvedValue([0.1, 0.2, 0.3]);

    const service = createService({ KNOWLEDGE_TOP_K: '6', KNOWLEDGE_MIN_SCORE: '0' });
    const results = await service.retrieve(
      'Berapa kapasitas tangki Avanza 2023?',
      'Toyota Avanza 1.3 E MT (2023)',
    );

    expect(embeddingMock.embedQuery).toHaveBeenCalledWith(
      'Berapa kapasitas tangki Avanza 2023?\nMobil: Toyota Avanza 1.3 E MT (2023)\nMobil: Toyota Avanza 2023',
    );
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(3);
    expect(results).toEqual([
      {
        id: 'chunk-1',
        documentId: 'doc-1',
        content: '# Spesifikasi\nKapasitas tangki 43 liter',
        metadata: { judul_utama: 'Toyota Avanza 2023', model: 'Avanza', tahun: '2023' },
        documentTitle: 'Kumpulan Spesifikasi Mobil',
        fileName: 'kb_spesifikasi_mobil.md',
        score: 0.9123,
      },
    ]);
  });

  it('returns all chunks for a matched vehicle without the similarity threshold', async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce(VEHICLES)
      .mockResolvedValueOnce([{ istilah: 'DOHC' }])
      .mockResolvedValueOnce([]);
    embeddingMock.embedQuery.mockResolvedValue([0.1, 0.2, 0.3]);

    await createService().retrieve('Berapa kapasitas tangki Avanza 2013?');

    const queryArg = prismaMock.$queryRaw.mock.calls[2][0] as { values: unknown[] };
    expect(queryArg.values).not.toContain(0.65);
    expect(queryArg.values).toContain(20);
  });

  it('keeps top-k and threshold for questions without a matched vehicle', async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce(VEHICLES)
      .mockResolvedValueOnce([{ istilah: 'DOHC' }])
      .mockResolvedValueOnce([]);
    embeddingMock.embedQuery.mockResolvedValue([0.1, 0.2, 0.3]);

    await createService().retrieve('Apa itu DOHC?');

    const queryArg = prismaMock.$queryRaw.mock.calls[2][0] as { values: unknown[] };
    expect(queryArg.values).toContain(0.65);
    expect(queryArg.values).toContain(6);
  });

  it('adds canonical glossary terms and expands comparison vehicles', async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce(VEHICLES)
      .mockResolvedValueOnce([{ istilah: 'DOHC' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(VEHICLES)
      .mockResolvedValueOnce([{ istilah: 'DOHC' }])
      .mockResolvedValueOnce([]);
    embeddingMock.embedQuery.mockResolvedValue([0.1, 0.2, 0.3]);

    const service = createService();
    await service.retrieve('Apa itu DOHC?');
    expect(embeddingMock.embedQuery).toHaveBeenLastCalledWith(
      'Apa itu DOHC?\nIstilah: apa itu DOHC?',
    );

    await service.retrieve('Avanza 2023 tangki 43 atau 45 liter?', 'Toyota Avanza 2023');
    expect(embeddingMock.embedQuery).toHaveBeenLastCalledWith(
      'Avanza 2023 tangki 43 atau 45 liter?\nMobil: Toyota Avanza 2023\nMobil: Toyota Avanza 2013\nMobil: Toyota Avanza 2023',
    );
  });
});
