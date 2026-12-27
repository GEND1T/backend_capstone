import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { KNOWLEDGE_EMBEDDING_DEFAULTS } from '../knowledge.constants.js';

interface EmbeddingConfig {
  apiKey: string;
  model: string;
  dimensions: number;
  batchSize: number;
  maxRetries: number;
}

interface GeminiBatchEmbedResponse {
  embeddings?: Array<{ values?: number[] }>;
}

/**
 * Calls Gemini batchEmbedContents (gemini-embedding-001) and returns
 * L2-normalized vectors matching the configured output dimensionality.
 */
@Injectable()
export class EmbeddingService {
  constructor(private readonly configService: ConfigService) {}

  async embedDocuments(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }

    const config = this.resolveConfig();
    const embeddings: number[][] = [];

    for (let start = 0; start < texts.length; start += config.batchSize) {
      const batch = texts.slice(start, start + config.batchSize);
      embeddings.push(...(await this.requestBatch(batch, config, KNOWLEDGE_EMBEDDING_DEFAULTS.TASK_TYPE)));
    }

    return embeddings;
  }

  async embedQuery(text: string): Promise<number[]> {
    const config = this.resolveConfig();
    const [embedding] = await this.requestBatch([text], config, 'RETRIEVAL_QUERY');
    return embedding;
  }

  private resolveConfig(): EmbeddingConfig {
    const apiKey = (this.configService.get<string>('GEMINI_API_KEY') ?? '').trim();
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY belum di-set di environment');
    }

    const model = (
      this.configService.get<string>('GEMINI_EMBEDDING_MODEL') || KNOWLEDGE_EMBEDDING_DEFAULTS.MODEL
    ).trim();
    const dimensions = Number(
      this.configService.get('GEMINI_EMBEDDING_DIM') || KNOWLEDGE_EMBEDDING_DEFAULTS.DIMENSIONS,
    );
    if (!Number.isInteger(dimensions) || dimensions <= 0) {
      throw new Error('GEMINI_EMBEDDING_DIM harus berupa bilangan bulat positif');
    }

    const batchSize = Math.min(
      Math.max(
        Number(
          this.configService.get('GEMINI_BATCH_SIZE') || KNOWLEDGE_EMBEDDING_DEFAULTS.BATCH_SIZE,
        ),
        1,
      ),
      KNOWLEDGE_EMBEDDING_DEFAULTS.MAX_BATCH_SIZE,
    );

    return {
      apiKey,
      model,
      dimensions,
      batchSize,
      maxRetries: KNOWLEDGE_EMBEDDING_DEFAULTS.MAX_RETRIES,
    };
  }

  private async requestBatch(
    texts: string[],
    config: EmbeddingConfig,
    taskType: string,
  ): Promise<number[][]> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.model}:batchEmbedContents`;
    const requestBody = {
      requests: texts.map((text) => ({
        model: `models/${config.model}`,
        content: { parts: [{ text }] },
        taskType,
        outputDimensionality: config.dimensions,
      })),
    };

    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': config.apiKey,
          },
          body: JSON.stringify(requestBody),
        });
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (attempt < config.maxRetries) {
          await sleep(500 * 2 ** (attempt - 1));
        }
        continue;
      }

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        const message = `Gemini embedding request gagal (${response.status}): ${detail.slice(0, 500)}`;
        if (response.status === 429 || response.status >= 500) {
          lastError = new Error(message);
          if (attempt < config.maxRetries) {
            // Free tier mengizinkan ~100 embedding/menit; tunggu jendela kuota berikutnya.
            const delay =
              response.status === 429
                ? KNOWLEDGE_EMBEDDING_DEFAULTS.RATE_LIMIT_RETRY_MS
                : 500 * 2 ** (attempt - 1);
            await sleep(delay);
          }
          continue;
        }
        throw new Error(message);
      }

      const json = (await response.json()) as GeminiBatchEmbedResponse;
      const embeddings = json.embeddings;
      if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
        throw new Error(
          `Respons embedding tidak valid: diharapkan ${texts.length} embedding, didapat ${embeddings?.length ?? 0}`,
        );
      }

      return embeddings.map((item, index) => {
        const values = item?.values;
        if (!Array.isArray(values) || values.length !== config.dimensions) {
          throw new Error(
            `Dimensi embedding chunk ke-${index} tidak sesuai (${values?.length ?? 0} != ${config.dimensions})`,
          );
        }
        return normalizeVector(values);
      });
    }

    throw lastError ?? new Error('Gemini embedding request gagal');
  }
}

function normalizeVector(values: number[]): number[] {
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(norm) || norm === 0) {
    return values;
  }
  return values.map((value) => value / norm);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
