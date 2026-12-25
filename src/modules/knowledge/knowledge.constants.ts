export const KNOWLEDGE_QUEUE = 'knowledge-ingestion';

export const KNOWLEDGE_JOBS = {
  INGEST_DOCUMENT: 'ingest-document',
} as const;

export const KNOWLEDGE_CHUNK_DEFAULTS = {
  SIZE: 1000,
  OVERLAP: 150,
  MARKDOWN_CHARS: 400,
} as const;

export const KNOWLEDGE_RETRIEVAL_DEFAULTS = {
  TOP_K: 6,
  MAX_K: 20,
  COMPARE_MULTIPLIER: 6,
  MIN_SCORE: 0.65,
} as const;

export const KNOWLEDGE_EMBEDDING_DEFAULTS = {
  MODEL: 'gemini-embedding-001',
  DIMENSIONS: 1536,
  TASK_TYPE: 'RETRIEVAL_DOCUMENT',
  BATCH_SIZE: 50,
  MAX_BATCH_SIZE: 100,
  MAX_RETRIES: 3,
  RATE_LIMIT_RETRY_MS: 60_000,
} as const;

export const KNOWLEDGE_ALLOWED_EXTENSIONS = ['.pdf', '.json', '.md', '.markdown', '.txt'] as const;

export const KNOWLEDGE_MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;
