import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { KnowledgeSourceType } from '@prisma/client';
import { RBAC_PERMISSIONS } from '../../common/constants/rbac.constants.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { GetKnowledgeDocumentsQueryDto } from './dto/get-knowledge-documents-query.dto.js';
import { UploadKnowledgeDocumentDto } from './dto/upload-knowledge-document.dto.js';
import { KnowledgeDocumentEntity } from './entities/knowledge-document.entity.js';
import { KnowledgeService, type UploadedKnowledgeFile } from './knowledge.service.js';
import { KNOWLEDGE_MAX_FILE_SIZE_BYTES } from './knowledge.constants.js';

@ApiTags('Knowledge Base')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Token JWT tidak valid atau belum dikirim' })
@Controller('admin/knowledge')
export class KnowledgeController {
  constructor(private readonly knowledgeService: KnowledgeService) {}

  @Post('documents')
  @RequirePermissions(RBAC_PERMISSIONS.KNOWLEDGE_MANAGE)
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: KNOWLEDGE_MAX_FILE_SIZE_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Upload dokumen knowledge base (Admin only)',
    description:
      'Menerima file PDF/JSON/MD/TXT, menyimpan dokumen berstatus PENDING, lalu memasukkan job ingestion (extract -> chunk -> embed -> insert) ke antrean BullMQ.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'sourceType'],
      properties: {
        file: { type: 'string', format: 'binary' },
        sourceType: { type: 'string', enum: Object.values(KnowledgeSourceType) },
        sourceId: { type: 'string' },
        title: { type: 'string' },
        metadata: { type: 'string', description: 'JSON object string (opsional)' },
      },
    },
  })
  @ApiAcceptedResponse({ type: KnowledgeDocumentEntity })
  @ApiBadRequestResponse({ description: 'File tidak ada / format tidak didukung / metadata invalid' })
  @ApiConflictResponse({ description: 'Dokumen duplikat (fileHash atau sourceType+sourceId sama)' })
  @ApiForbiddenResponse({ description: 'Hanya ADMIN yang dapat mengupload knowledge' })
  uploadDocument(
    @UploadedFile() file: UploadedKnowledgeFile | undefined,
    @Body() dto: UploadKnowledgeDocumentDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.knowledgeService.createDocument(file, dto, currentUser);
  }

  @Get('documents')
  @RequirePermissions(RBAC_PERMISSIONS.KNOWLEDGE_VIEW)
  @ApiOperation({ summary: 'Daftar dokumen knowledge base (Admin only)' })
  @ApiOkResponse({ type: [KnowledgeDocumentEntity] })
  @ApiForbiddenResponse({ description: 'Memerlukan permission knowledge.view' })
  findAll(@Query() query: GetKnowledgeDocumentsQueryDto) {
    return this.knowledgeService.findAll(query);
  }

  @Get('documents/:id')
  @RequirePermissions(RBAC_PERMISSIONS.KNOWLEDGE_VIEW)
  @ApiOperation({
    summary: 'Detail dokumen knowledge base beserta log ingestion (Admin only)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID KnowledgeDocument' })
  @ApiOkResponse({ type: KnowledgeDocumentEntity })
  @ApiForbiddenResponse({ description: 'Memerlukan permission knowledge.view' })
  @ApiNotFoundResponse({ description: 'Dokumen tidak ditemukan' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.knowledgeService.findOne(id);
  }

  @Delete('documents/:id')
  @RequirePermissions(RBAC_PERMISSIONS.KNOWLEDGE_MANAGE)
  @ApiOperation({
    summary: 'Hapus dokumen knowledge base beserta chunk & file (Admin only)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID KnowledgeDocument' })
  @ApiOkResponse({
    description: 'Dokumen berhasil dihapus',
    schema: {
      type: 'object',
      properties: {
        deleted: { type: 'boolean', example: true },
        id: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiForbiddenResponse({ description: 'Memerlukan permission knowledge.manage' })
  @ApiNotFoundResponse({ description: 'Dokumen tidak ditemukan' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.knowledgeService.remove(id);
  }
}
