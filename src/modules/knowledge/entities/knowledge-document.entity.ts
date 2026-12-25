import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  KnowledgeDocument,
  KnowledgeIngestionLog,
  KnowledgeSourceType,
  KnowledgeStatus,
  Prisma,
} from '@prisma/client';

export class KnowledgeIngestionLogEntity implements KnowledgeIngestionLog {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  documentId: string;

  @ApiProperty({ example: 'success', description: 'success | failed | partial' })
  status: string;

  @ApiProperty({ example: 12 })
  chunkCount: number;

  @ApiPropertyOptional({ nullable: true })
  errorMsg: string | null;

  @ApiProperty()
  runAt: Date;

  constructor(partial: Partial<KnowledgeIngestionLogEntity>) {
    Object.assign(this, partial);
  }
}

export class KnowledgeDocumentEntity implements KnowledgeDocument {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: KnowledgeSourceType })
  sourceType: KnowledgeSourceType;

  @ApiPropertyOptional({ nullable: true, example: 'P0171' })
  sourceId: string | null;

  @ApiProperty({ example: 'Kamus DTC P0171' })
  title: string;

  @ApiPropertyOptional({ nullable: true, example: 'p0171.pdf' })
  fileName: string | null;

  @ApiPropertyOptional({ nullable: true })
  filePath: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Ukuran file (bytes)' })
  fileSize: bigint | null;

  @ApiPropertyOptional({ nullable: true })
  fileHash: string | null;

  @ApiProperty({ enum: KnowledgeStatus })
  status: KnowledgeStatus;

  @ApiPropertyOptional({ nullable: true })
  errorMsg: string | null;

  @ApiProperty({ type: Object, description: 'Metadata filter dokumen' })
  metadata: Prisma.JsonValue;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  uploadedById: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiPropertyOptional({ description: 'Jumlah chunk yang sudah tersimpan' })
  chunkCount?: number;

  @ApiPropertyOptional({ type: [KnowledgeIngestionLogEntity] })
  ingestionLogs?: KnowledgeIngestionLogEntity[];

  constructor(partial: Partial<KnowledgeDocumentEntity>) {
    Object.assign(this, partial);
  }
}
