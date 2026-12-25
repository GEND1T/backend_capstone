import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { KnowledgeDocument, KnowledgeStatus, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { GetKnowledgeDocumentsQueryDto } from './dto/get-knowledge-documents-query.dto.js';
import { UploadKnowledgeDocumentDto } from './dto/upload-knowledge-document.dto.js';
import {
  KnowledgeDocumentEntity,
  KnowledgeIngestionLogEntity,
} from './entities/knowledge-document.entity.js';
import {
  KNOWLEDGE_ALLOWED_EXTENSIONS,
  KNOWLEDGE_JOBS,
  KNOWLEDGE_QUEUE,
} from './knowledge.constants.js';

export interface UploadedKnowledgeFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

@Injectable()
export class KnowledgeService {
  private readonly logger = new Logger(KnowledgeService.name);
  private readonly uploadDir = resolve(
    process.cwd(),
    process.env.KNOWLEDGE_UPLOAD_DIR || 'uploads/knowledge',
  );

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(KNOWLEDGE_QUEUE) private readonly knowledgeQueue: Queue,
  ) {}

  async createDocument(
    file: UploadedKnowledgeFile | undefined,
    dto: UploadKnowledgeDocumentDto,
    currentUser: AuthenticatedUser,
  ): Promise<KnowledgeDocumentEntity> {
    if (!file) {
      throw new BadRequestException('File wajib diupload pada field "file"');
    }
    if (!file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('File kosong');
    }

    const ext = extname(file.originalname).toLowerCase();
    if (!(KNOWLEDGE_ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
      throw new BadRequestException(
        `Format file tidak didukung. Gunakan salah satu: ${KNOWLEDGE_ALLOWED_EXTENSIONS.join(', ')}`,
      );
    }

    const metadata = this.parseMetadata(dto.metadata);
    const fileHash = createHash('sha256').update(file.buffer).digest('hex');

    const duplicate = await this.prisma.knowledgeDocument.findFirst({
      where: { fileHash },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException(
        `Dokumen dengan isi file yang sama sudah ada (ID: ${duplicate.id})`,
      );
    }

    await mkdir(this.uploadDir, { recursive: true });
    const filePath = join(this.uploadDir, `${randomUUID()}${ext}`);
    await writeFile(filePath, file.buffer);

    const title = dto.title?.trim() || basename(file.originalname, ext) || file.originalname;

    let document: KnowledgeDocument;
    try {
      document = await this.prisma.knowledgeDocument.create({
        data: {
          sourceType: dto.sourceType,
          sourceId: dto.sourceId?.trim() || null,
          title,
          fileName: file.originalname,
          filePath,
          fileSize: BigInt(file.size),
          fileHash,
          metadata,
          status: KnowledgeStatus.PENDING,
          uploadedById: currentUser.id,
        },
      });
    } catch (error) {
      await rm(filePath, { force: true }).catch(() => undefined);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Dokumen dengan sourceType & sourceId yang sama sudah ada');
      }
      throw error;
    }

    try {
      await this.knowledgeQueue.add(
        KNOWLEDGE_JOBS.INGEST_DOCUMENT,
        { documentId: document.id },
        {
          removeOnComplete: true,
          removeOnFail: 100,
        },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Gagal queueing ingestion dokumen ${document.id}: ${message}`);
      await this.prisma.knowledgeDocument
        .update({
          where: { id: document.id },
          data: {
            status: KnowledgeStatus.FAILED,
            errorMsg: 'Gagal memasukkan job ke antrean ingestion',
          },
        })
        .catch(() => undefined);
      throw new ServiceUnavailableException('Antrean ingestion tidak tersedia, coba lagi');
    }

    this.logger.log(`Queued ingestion for document ${document.id} (${document.title})`);
    return new KnowledgeDocumentEntity({ ...document, chunkCount: 0 });
  }

  async findAll(query: GetKnowledgeDocumentsQueryDto): Promise<KnowledgeDocumentEntity[]> {
    const documents = await this.prisma.knowledgeDocument.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.sourceType ? { sourceType: query.sourceType } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit ?? 50,
      include: {
        _count: { select: { chunks: true } },
      },
    });

    return documents.map(({ _count, ...document }) =>
      new KnowledgeDocumentEntity({
        ...document,
        chunkCount: _count.chunks,
      }),
    );
  }

  async findOne(id: string): Promise<KnowledgeDocumentEntity> {
    const loaded = await this.prisma.knowledgeDocument.findUnique({
      where: { id },
      include: {
        _count: { select: { chunks: true } },
      },
    });
    if (!loaded) {
      throw new NotFoundException(`Knowledge document with ID ${id} not found`);
    }

    const logs = await this.prisma.knowledgeIngestionLog.findMany({
      where: { documentId: id },
      orderBy: { runAt: 'desc' },
      take: 20,
    });

    const { _count, ...document } = loaded;

    return new KnowledgeDocumentEntity({
      ...document,
      chunkCount: _count.chunks,
      ingestionLogs: logs.map((log) => new KnowledgeIngestionLogEntity(log)),
    });
  }

  async remove(id: string): Promise<{ deleted: boolean; id: string }> {
    const document = await this.prisma.knowledgeDocument.findUnique({
      where: { id },
      select: { id: true, filePath: true },
    });
    if (!document) {
      throw new NotFoundException(`Knowledge document with ID ${id} not found`);
    }

    await this.prisma.$transaction([
      this.prisma.knowledgeIngestionLog.deleteMany({ where: { documentId: id } }),
      this.prisma.knowledgeDocument.delete({ where: { id } }),
    ]);

    if (document.filePath) {
      await rm(document.filePath, { force: true }).catch(() => undefined);
    }

    this.logger.log(`Deleted knowledge document ${id}`);
    return { deleted: true, id };
  }

  private parseMetadata(raw?: string): Prisma.InputJsonValue {
    if (!raw || !raw.trim()) {
      return {};
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BadRequestException('metadata harus berupa JSON object yang valid');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BadRequestException('metadata harus berupa JSON object');
    }
    return parsed as Prisma.InputJsonValue;
  }
}
