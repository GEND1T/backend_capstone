# Tools, Plugins, dan Dependencies Chatbot RAG AUTO

Dokumen ini mencatat tools, library, dan plugin yang **spesifik untuk Chatbot RAG** (ingestion dokumen, retrieval similarity search, dan generasi jawaban). Fokus pada komponen RAG saja, bukan seluruh sistem AUTO.

## Daftar Isi

1. [Backend RAG (NestJS)](#1-backend-rag-nestjs)
2. [Chatbot RAG (FastAPI)](#2-chatbot-rag-fastapi)
3. [Embedding dan Vector Search](#3-embedding-dan-vector-search)
4. [External APIs](#4-external-apis)
5. [Database untuk RAG](#5-database-untuk-rag)
6. [DevOps RAG](#6-devops-rag)

---

## 1. Backend RAG (NestJS)

Bagian backend yang handle **ingestion, retrieval, dan orchestration** chatbot RAG.

### Core Dependencies untuk RAG

| Tools | Versi | Fungsi |
|---|---|---|
| **NestJS** | `^10.x` | Framework; DI, decorators, module system untuk RAG services. |
| **TypeScript** | `^5.x` | Type safety. |
| **Node.js** | `20+` | Runtime. |

### Database dan Vector Search

| Tools | Versi | Fungsi |
|---|---|---|
| **Prisma** | `^5.x` | ORM; manage `knowledge_documents`, `knowledge_chunks`, `knowledge_ingestion_logs`. |
| **PostgreSQL** | `16-alpine` | OLTP database; schema RAG: dokumen, chunk, vector (1536 dim), metadata JSONB. |
| **pgvector** | (extension) | Vector data type, similarity operator `<=>` (cosine distance), GiST/HNSW index. |

### Embedding dan LLM

| Tools | Versi | Fungsi |
|---|---|---|
| **@google/generative-ai** | `^0.x` | Client library Gemini; `batchEmbedContents` untuk embedding dokumen dan query. |
| **Gemini API** | - | Model `gemini-embedding-001` (1536 dim, free tier) untuk RETRIEVAL_DOCUMENT dan RETRIEVAL_QUERY tasks. |

### Job Queue untuk Ingestion

| Tools | Versi | Fungsi |
|---|---|---|
| **BullMQ** | `^5.x` | Job queue; async ingestion dokumen (chunking, embedding, insert pgvector). |
| **Redis** | `7-alpine` | Backend untuk BullMQ queue. |
| **ioredis** | `^5.x` | Redis client library. |

### Text Processing dan Chunking

| Tools | Versi | Fungsi |
|---|---|---|
| **pdf-parse** | `^1.x` | Extract text dari file PDF. |
| **js-yaml** | `^4.x` | Parse YAML untuk JSON parsing. |
| **string-similarity** | `^4.x` | Fuzzy matching model kendaraan; Levenshtein distance ≥ 0.8. |

### Validation dan DTO

| Tools | Versi | Fungsi |
|---|---|---|
| **class-validator** | `^0.x` | Validasi DTO (chat request, knowledge upload, file extensions). |
| **class-transformer** | `^0.x` | DTO transformation. |

### Core Modules NestJS untuk RAG

| Modul | File | Fungsi |
|---|---|---|
| **KnowledgeModule** | `src/modules/knowledge/` | Ingestion, retrieval, embedding pipeline. |
| **ChatModule** | `src/modules/chat/` | Chat controller, chat service, kendaraan resolution. |
| **TelemetryModule** | `src/modules/telemetry/` | Live vehicle status (untuk auto `carModel` resolution). |

### Key Services Backend RAG

| Service | Fungsi |
|---|---|
| **KnowledgeService** | Upload dokumen, manage status (PENDING → PROCESSING → READY). |
| **KnowledgeRetrievalService** | Query pgvector cosine similarity, filter metadata (model/tahun), threshold 0.65. |
| **EmbeddingService** | Call Gemini embedding API; retry 429 (60 detik), normalisasi L2. |
| **ChatService** | Orchestrate retrieval + panggil `/answer` chatbot, resolve `carModel` dari `vehicleId`. |
| **DocumentChunker** | Parse markdown-aware (H1/H2), tabel split, glosarium 1 term/chunk. |

---

## 2. Chatbot RAG (FastAPI)

Service stateless Python yang hanya generasi jawaban dari konteks dokumen.

### Core Framework

| Tools | Versi | Fungsi |
|---|---|---|
| **FastAPI** | `^0.100.x` | Async web framework; endpoint `/answer`, `/health`. |
| **Uvicorn** | `^0.24.x` | ASGI server. |
| **Python** | `3.10+` | Runtime. |

### LLM dan Embedding

| Tools | Versi | Fungsi |
|---|---|---|
| **langchain-google-genai** | `^0.x` | LangChain wrapper Gemini; `ChatGoogleGenerativeAI` untuk chat completion. |
| **langchain-core** | `^0.x` | Base classes LangChain. |
| **google-generativeai** | `^0.x` | Direct Gemini API client. |

### Request dan Validation

| Tools | Versi | Fungsi |
|---|---|---|
| **Pydantic** | `^2.x` | Request/response validation, serialization; `AnswerRequest`, `AnswerResponse`. |
| **python-dotenv** | - | Load `.env`: `GEMINI_API_KEY`, `GEMINI_CHAT_MODEL`, `ENABLE_DIAGNOSTIC`. |

### Logging

| Tools | Versi | Fungsi |
|---|---|---|
| **logging** | (built-in) | JSON logging per request `/answer`; latency, `docs`, `answer_len`, status. |

### CORS

| Tools | Versi | Fungsi |
|---|---|---|
| **fastapi.middleware.cors** | (built-in) | CORS middleware untuk cross-origin requests. |

### Containerization

| Tools | Versi | Fungsi |
|---|---|---|
| **Dockerfile** | - | Build image Python 3.10 + FastAPI. |
| **requirements.txt** | - | Dependency lock file. |

### Key Endpoint Chatbot RAG

| Endpoint | Metode | Fungsi |
|---|---|---|
| `/answer` | POST | Menerima `question`, `documents`, `car_model`, `dtc_code`, `ml_status`, `sensor_data`; return `reply` + `sources`. |
| `/health` | GET | Health check; return 200 jika ready. |

---

## 3. Embedding dan Vector Search

### Embedding Pipeline

```
Dokumen teks
    ↓
[Chunking (backend)]
    ↓
Text chunks (1-50 per batch)
    ↓
[Gemini Embedding API]
    taskType: RETRIEVAL_DOCUMENT
    model: gemini-embedding-001
    dimensions: 1536
    ↓
Normalized L2 vectors
    ↓
[Insert to pgvector]
```

### Query Embedding Pipeline

```
User question + car_model
    ↓
[Enrich query (backend)]
    ↓
Enriched text
    ↓
[Gemini Embedding API]
    taskType: RETRIEVAL_QUERY
    model: gemini-embedding-001
    ↓
Query vector (1536 dim)
    ↓
[pgvector cosine similarity search]
    score >= 0.65 threshold
    ↓
Top-K similar chunks (default K=6)
```

### Configuration Embedding

| Parameter | Default | Keterangan |
|---|---|---|
| `GEMINI_EMBEDDING_MODEL` | `gemini-embedding-001` | Model embedding. |
| `GEMINI_EMBEDDING_DIM` | `1536` | Output dimensi. |
| `GEMINI_BATCH_SIZE` | `50` | Chunk per batch embedding. |
| `KNOWLEDGE_TOP_K` | `6` | Chunk diambil (normal query). |
| `KNOWLEDGE_MIN_SCORE` | `0.65` | Threshold similarity cosine. |
| `RATE_LIMIT_RETRY_MS` | `60000` | Tunggu retry 429 (60 detik). |

---

## 4. External APIs

### Google Gemini API

| Komponen | Endpoint | Model | Task | Dimensi | Fungsi |
|---|---|---|---|---|---|
| **Embedding** | `batchEmbedContents` | `gemini-embedding-001` | RETRIEVAL_DOCUMENT / RETRIEVAL_QUERY | 1536 | Embedding dokumen dan query; free tier ~1500 RPM. |
| **Chat** | `generateContent` | `gemini-3.5-flash-lite` | - | - | Generasi jawaban (hanya di chatbot FastAPI, bukan backend). |

### Rate Limiting

- **Free tier**: ~1500 RPM untuk embedding.
- **Response**: 429 Too Many Requests jika limit tercapai.
- **Strategy**: Backend retry menunggu 60 detik, maksimal 3 percobaan.

---

## 5. Database untuk RAG

### PostgreSQL Schema RAG

| Tabel | Kolom Utama | Tipe | Fungsi |
|---|---|---|---|
| `knowledge_documents` | id, title, fileName, filePath, status, uploadedById, errorMsg | - | Metadata dokumen upload. |
| `knowledge_chunks` | id, document_id, content, embedding, metadata | vector (1536 dim), JSONB | Chunk dengan embedding dan metadata (merek, model, tahun, source, istilah). |
| `knowledge_ingestion_logs` | document_id, status, chunkCount, errorMsg, runAt | - | Log hasil ingestion. |

### pgvector Extensions

| Feature | Fungsi |
|---|---|
| **Vector Type** | Column type untuk menyimpan embedding 1536 dimensi. |
| **Similarity Operator `<=>`** | Cosine distance: `1 - (embedding <=> query_vector)` = similarity score. |
| **Index GiST/HNSW** | Accelerate nearest neighbor search; default GiST. |

### Metadata Chunk Structure (JSONB)

```json
{
  "judul_utama": "Spesifikasi Mobil: Toyota Avanza 1.3 E MT (2023)",
  "sub_bagian": "2. Spesifikasi Teknis",
  "merek": "Toyota",
  "model": "Avanza",
  "tahun": "2023",
  "varian": "1.3 E MT",
  "source": "kb_spesifikasi_mobil.md",
  "istilah": "kapasitas oli"
}
```

Filter retrieval berdasarkan `metadata->>'model'` dan `metadata->>'tahun'`.

---

## 6. DevOps RAG

### Containerization

| Component | Image | Size | Fungsi |
|---|---|---|---|
| **Backend RAG** | `node:20-alpine` | ~300 MB | NestJS + dependencies; build TypeScript. |
| **Chatbot RAG** | `python:3.10-slim` | ~355 MB | FastAPI + Gemini client. |
| **PostgreSQL** | `postgres:16-alpine` | ~95 MB | Database + pgvector. |
| **Redis** | `redis:7-alpine` | ~36 MB | BullMQ backend. |

### Docker Compose untuk RAG

```yaml
services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: capstone_db
      POSTGRES_USER: admin_capstone
  
  redis:
    image: redis:7-alpine
  
  backend:
    build: .
    depends_on:
      - postgres
      - redis
    environment:
      DATABASE_URL: postgresql://...
      CHATBOT_SERVICE_URL: http://chatbot:8000
      GEMINI_API_KEY: ${GEMINI_API_KEY}
  
  chatbot:
    build: ../chatbot_rag
    environment:
      GEMINI_API_KEY: ${GEMINI_API_KEY}
    networks:
      - carapp-net
```

### Network Configuration

| Config | Value | Fungsi |
|---|---|---|
| **Network name** | `carapp-net` | Service-to-service communication. |
| **Network type** | bridge (bukan internal) | Agar container akses Gemini API internet. |
| **Chatbot port** | `8000` (internal only) | Backend akses via `http://chatbot:8000`; tidak publish ke host. |
| **Backend port** | `3000` / `3001` (lokal) | Expose ke host untuk Swagger/API. |

### Environment Variables Backend RAG

```env
# Database
DATABASE_URL=postgresql://admin_capstone:password@postgres:5432/capstone_db

# Gemini
GEMINI_API_KEY=sk-...

# RAG Config
CHATBOT_SERVICE_URL=http://chatbot:8000
KNOWLEDGE_TOP_K=6
KNOWLEDGE_MIN_SCORE=0.65
KNOWLEDGE_UPLOAD_DIR=uploads/knowledge

# Server
PORT=3000
```

### Environment Variables Chatbot RAG

```env
GEMINI_API_KEY=sk-...
GEMINI_CHAT_MODEL=gemini-3.5-flash-lite
ENABLE_DIAGNOSTIC=false
CORS_ORIGINS=http://localhost:3000,http://localhost:3001
```

---

## 7. Pipeline Ringkas RAG

```
┌─────────────────────────────────────────┐
│  Admin Upload Dokumen                   │
│  POST /api/v1/admin/knowledge/documents │
└────────────────┬────────────────────────┘
                 │
                 ▼
         ┌───────────────┐
         │  File Save    │
         │ + BullMQ Job  │
         └───────┬───────┘
                 │
         ┌───────▼─────────────┐
         │ KnowledgeIngestion  │
         │ Processor (Worker)  │
         └───────┬─────────────┘
                 │
     ┌───────────┼───────────┐
     │           │           │
     ▼           ▼           ▼
 ┌─────┐  ┌──────┐  ┌──────────┐
 │Text │  │Chunk │  │Embedding │
 │Load │  │RA    │  │(Gemini)  │
 └─────┘  └──────┘  └──────┬───┘
                            │
                    ┌───────▼────────┐
                    │  pgvector DB   │
                    │ READY status   │
                    └────────────────┘
                            │
┌─────────────────────────────────────────┐
│  User Chat Request                      │
│  POST /api/v1/chat (JWT + question)     │
└────────────┬─────────────────────────────┘
             │
     ┌───────▼──────────────┐
     │  Resolve carModel    │
     │  (vehicleId → DB)    │
     └───────┬──────────────┘
             │
     ┌───────▼──────────────┐
     │  Embedding Query     │
     │  (Gemini 1536 dim)   │
     └───────┬──────────────┘
             │
     ┌───────▼──────────────────────┐
     │  Retrieval pgvector          │
     │  Filter: model, tahun        │
     │  Score >= 0.65               │
     │  Top-K=6                     │
     └───────┬──────────────────────┘
             │
     ┌───────▼──────────────┐
     │  POST /answer        │
     │  Chatbot FastAPI     │
     │  (Gemini chat)       │
     └───────┬──────────────┘
             │
     ┌───────▼──────────────┐
     │  Extract sources     │
     │  Return reply        │
     └───────┬──────────────┘
             │
     ┌───────▼──────────────┐
     │  200 { reply, sources}
     │  Frontend display    │
     └──────────────────────┘
```

---

## 8. Known Gaps

- **DTC diagnostik** masih off (`ENABLE_DIAGNOSTIC=false`); perlu dokumen DTC di-ingest.
- **Vision/ML service** belum integrated ke RAG (scope berbeda).
- **Riwayat chat** stateless; tidak disimpan per session.
- **Multi-language** hardcoded Bahasa Indonesia di system prompt.
