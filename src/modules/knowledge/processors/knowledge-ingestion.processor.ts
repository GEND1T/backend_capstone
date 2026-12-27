import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { KnowledgeStatus } from '@prisma/client';
import { Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { KNOWLEDGE_QUEUE } from '../knowledge.constants.js';
import { chunkDocument } from '../services/document-chunker.js';
import { EmbeddingService } from '../services/embedding.service.js';
import { extractText } from '../services/text-extractor.js';

interface KnowledgeIngestionJobData {
  documentId: string;
}

/**
 * BullMQ worker: extract text -> chunk -> embed (Gemini) -> insert knowledge_chunks.
 */
@Processor(KNOWLEDGE_QUEUE)
export class KnowledgeIngestionProcessor extends WorkerHost {
  private readonly logger = new Logger(KnowledgeIngestionProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddingService: EmbeddingService,
  ) {
    super();
  }

  async process(
    job: Job<KnowledgeIngestionJobData>,
  ): Promise<{ documentId: string; chunkCount: number }> {
    const documentId = job.data?.documentId;
    if (!documentId) {
      throw new Error('documentId wajib ada pada payload job');
    }

    const document = await this.prisma.knowledgeDocument.findUnique({
      where: { id: documentId },
    });
    if (!document) {
      throw new Error(`KnowledgeDocument ${documentId} tidak ditemukan`);
    }
    if (document.status === KnowledgeStatus.ARCHIVED) {
      this.logger.warn(`Document ${documentId} is ARCHIVED, skipping ingestion`);
      return { documentId, chunkCount: 0 };
    }
    if (!document.filePath) {
      throw new Error(`KnowledgeDocument ${documentId} tidak memiliki filePath`);
    }

    await this.prisma.knowledgeDocument.update({
      where: { id: documentId },
      data: { status: KnowledgeStatus.PROCESSING, errorMsg: null },
    });

    try {
      const buffer = await readFile(document.filePath);
      const text = await extractText(buffer, document.fileName ?? document.filePath);
      const baseMetadata =
        document.metadata && typeof document.metadata === 'object' && !Array.isArray(document.metadata)
          ? (document.metadata as Record<string, unknown>)
          : {};
      const chunks = chunkDocument(text, document.fileName ?? document.filePath, {
        ...baseMetadata,
        source: document.fileName ?? basename(document.filePath),
      });
      if (chunks.length === 0) {
        throw new Error('Tidak ada teks yang bisa diekstrak dari dokumen');
      }

      const embeddings = await this.embeddingService.embedDocuments(
        chunks.map((chunk) => chunk.content),
      );
      if (embeddings.length !== chunks.length) {
        throw new Error(
          `Jumlah embedding (${embeddings.length}) tidak sama dengan jumlah chunk (${chunks.length})`,
        );
      }

      const now = new Date();

      await this.prisma.$transaction(
        async (tx) => {
          await tx.knowledgeChunk.deleteMany({ where: { documentId } });

          for (let index = 0; index < chunks.length; index++) {
            const metadataJson = JSON.stringify(chunks[index].metadata);
            const vectorLiteral = `[${embeddings[index].join(',')}]`;
            await tx.$executeRaw`
              INSERT INTO "knowledge_chunks"
                ("id", "document_id", "chunk_index", "content", "source_type", "embedding", "metadata", "created_at")
              VALUES
                (${randomUUID()}, ${documentId}, ${index}, ${chunks[index].content},
                 ${document.sourceType}::"KnowledgeSourceType", ${vectorLiteral}::vector,
                 ${metadataJson}::jsonb, ${now})
            `;
          }

          await tx.knowledgeDocument.update({
            where: { id: documentId },
            data: { status: KnowledgeStatus.READY, errorMsg: null },
          });
          await tx.knowledgeIngestionLog.create({
            data: {
              documentId,
              status: 'success',
              chunkCount: chunks.length,
            },
          });
        },
        { timeout: 60_000 },
      );

      this.logger.log(`Ingested document ${documentId}: ${chunks.length} chunks`);
      return { documentId, chunkCount: chunks.length };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Ingestion failed for document ${documentId}: ${message}`);

      await this.prisma.knowledgeDocument
        .update({
          where: { id: documentId },
          data: { status: KnowledgeStatus.FAILED, errorMsg: message.slice(0, 2000) },
        })
        .catch(() => undefined);
      await this.prisma.knowledgeIngestionLog
        .create({
          data: {
            documentId,
            status: 'failed',
            chunkCount: 0,
            errorMsg: message.slice(0, 2000),
          },
        })
        .catch(() => undefined);

      throw error;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(
      `Knowledge ingestion job ${job?.id ?? 'unknown'} failed: ${error.message}`,
    );
  }
}
