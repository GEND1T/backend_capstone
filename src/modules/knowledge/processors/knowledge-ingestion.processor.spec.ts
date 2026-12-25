import { KnowledgeSourceType, KnowledgeStatus } from '@prisma/client';
import type { Job } from 'bullmq';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../core/prisma/prisma.service.js';
import { KNOWLEDGE_JOBS } from '../knowledge.constants.js';
import type { EmbeddingService } from '../services/embedding.service.js';
import { KnowledgeIngestionProcessor } from './knowledge-ingestion.processor.js';

describe('KnowledgeIngestionProcessor', () => {
  let processor: KnowledgeIngestionProcessor;
  let tempDir: string;

  const txMock = {
    knowledgeChunk: { deleteMany: vi.fn() },
    knowledgeDocument: { update: vi.fn() },
    knowledgeIngestionLog: { create: vi.fn() },
    $executeRaw: vi.fn(),
  };

  const prismaMock = {
    knowledgeDocument: { findUnique: vi.fn(), update: vi.fn() },
    knowledgeIngestionLog: { create: vi.fn() },
    $transaction: vi.fn(),
  };

  const embeddingMock = { embedDocuments: vi.fn() };

  const documentId = '11111111-1111-4111-8111-111111111111';

  beforeEach(async () => {
    vi.clearAllMocks();
    tempDir = await mkdtemp(join(tmpdir(), 'knowledge-processor-'));
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof txMock) => Promise<unknown>) => callback(txMock),
    );
    processor = new KnowledgeIngestionProcessor(
      prismaMock as unknown as PrismaService,
      embeddingMock as unknown as EmbeddingService,
    );
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('extracts, chunks, embeds, inserts chunks, and marks document READY', async () => {
    const filePath = join(tempDir, 'p0171.md');
    await writeFile(filePath, '# P0171\nMesin lean fuel mixture.\n\nCek vacuum leak.');

    prismaMock.knowledgeDocument.findUnique.mockResolvedValue({
      id: documentId,
      filePath,
      fileName: 'p0171.md',
      status: KnowledgeStatus.PENDING,
      sourceType: KnowledgeSourceType.DTC_DICTIONARY,
      metadata: { dtc: 'P0171' },
    });
    prismaMock.knowledgeDocument.update.mockResolvedValue({});
    embeddingMock.embedDocuments.mockResolvedValue([[0.1, 0.2, 0.3]]);

    const job = {
      id: 'job-1',
      name: KNOWLEDGE_JOBS.INGEST_DOCUMENT,
      data: { documentId },
    } as unknown as Job;

    const result = await processor.process(job);

    expect(result).toEqual({ documentId, chunkCount: 1 });
    expect(embeddingMock.embedDocuments).toHaveBeenCalledWith([
      '# P0171\nMesin lean fuel mixture.\nCek vacuum leak.',
    ]);
    expect(txMock.knowledgeChunk.deleteMany).toHaveBeenCalledWith({
      where: { documentId },
    });
    expect(txMock.$executeRaw).toHaveBeenCalledTimes(1);
    expect(txMock.knowledgeDocument.update).toHaveBeenCalledWith({
      where: { id: documentId },
      data: { status: KnowledgeStatus.READY, errorMsg: null },
    });
    expect(txMock.knowledgeIngestionLog.create).toHaveBeenCalledWith({
      data: { documentId, status: 'success', chunkCount: 1 },
    });
  });

  it('marks document FAILED and writes a failed log when embedding fails', async () => {
    const filePath = join(tempDir, 'doc.md');
    await writeFile(filePath, 'Isi dokumen');

    prismaMock.knowledgeDocument.findUnique.mockResolvedValue({
      id: documentId,
      filePath,
      fileName: 'doc.md',
      status: KnowledgeStatus.PENDING,
      sourceType: KnowledgeSourceType.APP_ABOUT,
      metadata: {},
    });
    prismaMock.knowledgeDocument.update.mockResolvedValue({});
    prismaMock.knowledgeIngestionLog.create.mockResolvedValue({});
    embeddingMock.embedDocuments.mockRejectedValue(new Error('boom'));

    const job = {
      id: 'job-2',
      name: KNOWLEDGE_JOBS.INGEST_DOCUMENT,
      data: { documentId },
    } as unknown as Job;

    await expect(processor.process(job)).rejects.toThrow('boom');

    expect(prismaMock.knowledgeDocument.update).toHaveBeenLastCalledWith({
      where: { id: documentId },
      data: { status: KnowledgeStatus.FAILED, errorMsg: 'boom' },
    });
    expect(prismaMock.knowledgeIngestionLog.create).toHaveBeenCalledWith({
      data: { documentId, status: 'failed', chunkCount: 0, errorMsg: 'boom' },
    });
  });
});
