import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmbeddingService } from './embedding.service.js';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

function mockFetchJson(payload: unknown, ok = true, status = 200) {
  return vi.fn().mockResolvedValue({
    ok,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  });
}

describe('EmbeddingService', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls batchEmbedContents with correct model/task/dimensions and normalizes vectors', async () => {
    const fetchMock = mockFetchJson({
      embeddings: [{ values: [3, 4, 0, 0] }, { values: [0, 0, 5, 0] }],
    });
    vi.stubGlobal('fetch', fetchMock);

    const service = new EmbeddingService(
      makeConfig({
        GEMINI_API_KEY: 'test-key',
        GEMINI_EMBEDDING_MODEL: 'gemini-embedding-001',
        GEMINI_EMBEDDING_DIM: '4',
        GEMINI_BATCH_SIZE: '50',
      }),
    );

    const vectors = await service.embedDocuments(['chunk a', 'chunk b']);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents',
    );
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');

    const body = JSON.parse(init.body as string);
    expect(body.requests).toHaveLength(2);
    expect(body.requests[0]).toMatchObject({
      model: 'models/gemini-embedding-001',
      taskType: 'RETRIEVAL_DOCUMENT',
      outputDimensionality: 4,
      content: { parts: [{ text: 'chunk a' }] },
    });

    expect(vectors[0][0]).toBeCloseTo(0.6);
    expect(vectors[0][1]).toBeCloseTo(0.8);
    expect(vectors[1][2]).toBeCloseTo(1);
  });

  it('batches requests according to GEMINI_BATCH_SIZE', async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          embeddings: body.requests.map(() => ({ values: [1, 0, 0, 0] })),
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const service = new EmbeddingService(
      makeConfig({ GEMINI_API_KEY: 'k', GEMINI_EMBEDDING_DIM: '4', GEMINI_BATCH_SIZE: '2' }),
    );

    const vectors = await service.embedDocuments(['a', 'b', 'c']);
    expect(vectors).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('calls batchEmbedContents with RETRIEVAL_QUERY for embedQuery', async () => {
    const fetchMock = mockFetchJson({ embeddings: [{ values: [3, 4, 0, 0] }] });
    vi.stubGlobal('fetch', fetchMock);

    const service = new EmbeddingService(
      makeConfig({ GEMINI_API_KEY: 'k', GEMINI_EMBEDDING_DIM: '4' }),
    );

    const vector = await service.embedQuery('berapa kapasitas tangki?');

    expect(vector[0]).toBeCloseTo(0.6);
    expect(vector[1]).toBeCloseTo(0.8);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.requests[0]).toMatchObject({
      taskType: 'RETRIEVAL_QUERY',
      outputDimensionality: 4,
      content: { parts: [{ text: 'berapa kapasitas tangki?' }] },
    });
  });

  it('waits a minute and retries on 429 rate limit', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 429, text: async () => 'quota' })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ embeddings: [{ values: [1, 0, 0, 0] }] }),
        });
      vi.stubGlobal('fetch', fetchMock);

      const service = new EmbeddingService(
        makeConfig({ GEMINI_API_KEY: 'k', GEMINI_EMBEDDING_DIM: '4' }),
      );
      const pending = service.embedDocuments(['x']);
      await vi.advanceTimersByTimeAsync(60_000);
      const vectors = await pending;

      expect(vectors).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('throws when GEMINI_API_KEY is missing', async () => {
    const service = new EmbeddingService(makeConfig({}));
    await expect(service.embedDocuments(['x'])).rejects.toThrow('GEMINI_API_KEY');
  });

  it('throws on dimension mismatch or non-retryable HTTP error', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchJson({ embeddings: [{ values: [1, 2] }] }),
    );
    const service = new EmbeddingService(
      makeConfig({ GEMINI_API_KEY: 'k', GEMINI_EMBEDDING_DIM: '4' }),
    );
    await expect(service.embedDocuments(['x'])).rejects.toThrow('Dimensi embedding');

    const badFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => 'bad request',
    });
    vi.stubGlobal('fetch', badFetch);
    await expect(service.embedDocuments(['x'])).rejects.toThrow('Gemini embedding request gagal (400)');
    expect(badFetch).toHaveBeenCalledTimes(1);
  });
});
