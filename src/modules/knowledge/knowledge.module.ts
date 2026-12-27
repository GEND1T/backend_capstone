import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { KnowledgeController } from './knowledge.controller.js';
import { KnowledgeService } from './knowledge.service.js';
import { KNOWLEDGE_QUEUE } from './knowledge.constants.js';
import { KnowledgeIngestionProcessor } from './processors/knowledge-ingestion.processor.js';
import { EmbeddingService } from './services/embedding.service.js';
import { KnowledgeRetrievalService } from './services/knowledge-retrieval.service.js';

@Module({
  imports: [
    BullModule.registerQueue({
      name: KNOWLEDGE_QUEUE,
    }),
  ],
  controllers: [KnowledgeController],
  providers: [
    KnowledgeService,
    KnowledgeIngestionProcessor,
    EmbeddingService,
    KnowledgeRetrievalService,
  ],
  exports: [KnowledgeService, EmbeddingService, KnowledgeRetrievalService],
})
export class KnowledgeModule {}
