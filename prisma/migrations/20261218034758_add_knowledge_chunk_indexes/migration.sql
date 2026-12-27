-- pg_trgm untuk index keyword (gin_trgm_ops)
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Index vektor (HNSW, cosine similarity)
CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_idx
  ON "knowledge_chunks" USING hnsw (embedding vector_cosine_ops);

-- Index keyword (trigram)
CREATE INDEX IF NOT EXISTS knowledge_chunks_content_trgm_idx
  ON "knowledge_chunks" USING gin (content gin_trgm_ops);

-- Index filter metadata (JSONB)
CREATE INDEX IF NOT EXISTS knowledge_chunks_metadata_idx
  ON "knowledge_chunks" USING gin (metadata);
