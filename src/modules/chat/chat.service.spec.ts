import type { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import type { PrismaService } from '../../core/prisma/prisma.service.js';
import type { RedisService } from '../../core/redis/redis.service.js';
import type { KnowledgeRetrievalService } from '../knowledge/services/knowledge-retrieval.service.js';
import { ChatService } from './chat.service.js';

const DRIVER: AuthenticatedUser = {
  id: 'user-1',
  email: 'driver@auto.local',
  name: 'Driver',
  role: Role.DRIVER,
  isActive: true,
  roles: ['driver'],
  permissions: ['vehicle.view.own'],
};

const ADMIN: AuthenticatedUser = {
  id: 'admin-1',
  email: 'admin@auto.local',
  name: 'Admin',
  role: Role.ADMIN,
  isActive: true,
  roles: ['admin'],
  permissions: ['all.manage'],
};

function makeConfig(values: Record<string, string | undefined> = {}): ConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

describe('ChatService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function createService(
    retrieval: Partial<KnowledgeRetrievalService>,
    deps: { vehicles?: unknown[]; vehicleById?: unknown; onlineIds?: string[] } = {},
  ) {
    const prisma = {
      vehicle: {
        findMany: vi.fn().mockResolvedValue(deps.vehicles ?? []),
        findUnique: vi.fn().mockResolvedValue(deps.vehicleById ?? null),
      },
    };
    const redis = {
      getOnlineVehicleIds: vi.fn().mockResolvedValue(deps.onlineIds ?? []),
    };
    return new ChatService(
      makeConfig({ CHATBOT_SERVICE_URL: 'http://chatbot:8000/' }),
      retrieval as unknown as KnowledgeRetrievalService,
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
      new CaslAbilityFactory(),
    );
  }

  it('retrieves chunks, calls chatbot /answer, and returns reply + sources', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        reply: 'Kapasitas tangki 43 liter [Dokumen 1].',
        sources: [{ judul_utama: 'Toyota Avanza 2023', source: 'kb_spesifikasi_mobil.md' }],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const service = createService({
      retrieve: vi.fn().mockResolvedValue([
        {
          id: 'c1',
          documentId: 'd1',
          content: 'Kapasitas tangki 43 liter',
          metadata: {
            judul_utama: 'Spesifikasi Mobil: Toyota Avanza 1.3 E MT (2023)',
            sub_bagian: '2. Spesifikasi Teknis',
            source: 'kb_spesifikasi_mobil.md',
          },
          documentTitle: 'Kumpulan Spesifikasi Mobil',
          fileName: 'kb_spesifikasi_mobil.md',
          score: 0.9,
        },
      ]),
    });

    const result = await service.chat(
      {
        question: 'Berapa kapasitas tangki Avanza 2023?',
        carModel: 'Toyota Avanza 1.3 E MT (2023)',
      },
      DRIVER,
    );

    expect(result.reply).toContain('43 liter');
    expect(result.sources).toEqual([
      { judul_utama: 'Toyota Avanza 2023', source: 'kb_spesifikasi_mobil.md' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://chatbot:8000/answer');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      question: 'Berapa kapasitas tangki Avanza 2023?',
      car_model: 'Toyota Avanza 1.3 E MT (2023)',
      documents: [
        {
          judul_utama: 'Spesifikasi Mobil: Toyota Avanza 1.3 E MT (2023)',
          sub_bagian: '2. Spesifikasi Teknis',
          source: 'kb_spesifikasi_mobil.md',
          content: 'Kapasitas tangki 43 liter',
        },
      ],
    });
  });

  it('returns refusal directly when no chunks are retrieved', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const service = createService({ retrieve: vi.fn().mockResolvedValue([]) });
    const result = await service.chat({ question: 'asdkjhasd qweqwe' }, DRIVER);

    expect(result.sources).toEqual([]);
    expect(result.reply).toContain('tidak tersedia');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws ServiceUnavailable when chatbot is unreachable and rejects sensorData > 20', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    const service = createService({
      retrieve: vi.fn().mockResolvedValue([
        {
          id: 'c1',
          documentId: 'd1',
          content: 'isi',
          metadata: {},
          documentTitle: 'Dok',
          fileName: 'doc.md',
          score: 0.9,
        },
      ]),
    });

    await expect(service.chat({ question: 'cek' }, DRIVER)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(
      service.chat(
        {
          question: 'cek',
          sensorData: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`s${i}`, i])),
        },
        DRIVER,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('uses owned vehicle data when vehicleId is sent and ignores carModel', async () => {
    const retrieve = vi.fn().mockResolvedValue([
      {
        id: 'c1',
        documentId: 'd1',
        content: 'Kapasitas oli 3,5 liter',
        metadata: {},
        documentTitle: 'Dok',
        fileName: 'doc.md',
        score: 0.9,
      },
    ]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ reply: '3,5 liter', sources: [] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const service = createService(
      { retrieve },
      {
        vehicleById: {
          id: 'v1',
          userId: DRIVER.id,
          brand: 'Toyota',
          model: 'Avanza',
          year: 2023,
        },
      },
    );

    await service.chat(
      { question: 'berapa kapasitas oli?', vehicleId: 'v1', carModel: 'Honda Brio 2020' },
      DRIVER,
    );

    expect(retrieve).toHaveBeenCalledWith('berapa kapasitas oli?', 'Toyota Avanza 2023');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).car_model).toBe('Toyota Avanza 2023');
  });

  it('rejects a vehicleId owned by another user for driver, but allows admin', async () => {
    const retrieve = vi.fn().mockResolvedValue([]);
    const service = createService(
      { retrieve },
      {
        vehicleById: {
          id: 'v1',
          userId: 'other-user',
          brand: 'Toyota',
          model: 'Avanza',
          year: 2023,
        },
      },
    );

    await expect(service.chat({ question: 'cek', vehicleId: 'v1' }, DRIVER)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    const adminResult = await service.chat({ question: 'cek', vehicleId: 'v1' }, ADMIN);
    expect(adminResult.sources).toEqual([]);
    expect(retrieve).toHaveBeenCalledWith('cek', 'Toyota Avanza 2023');
  });

  it('normalizes missing or object source fields to "-" without [object Object]', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          reply: 'Jawaban tersedia.',
          sources: [{ judul_utama: { nested: true }, source: null }, { judul_utama: 42, source: 'a.md' }],
        }),
      }),
    );

    const service = createService({
      retrieve: vi.fn().mockResolvedValue([
        {
          id: 'c1',
          documentId: 'd1',
          content: 'isi',
          metadata: {},
          documentTitle: 'Dok',
          fileName: 'doc.md',
          score: 0.9,
        },
      ]),
    });

    const result = await service.chat({ question: 'cek' }, DRIVER);
    expect(result.sources).toEqual([
      { judul_utama: '-', source: '-' },
      { judul_utama: '42', source: 'a.md' },
    ]);
  });

  it('auto-selects the only online vehicle of the logged-in user', async () => {
    const retrieve = vi.fn().mockResolvedValue([]);
    const service = createService(
      { retrieve },
      {
        vehicles: [
          { id: 'v1', brand: 'Toyota', model: 'Avanza', year: 2023 },
          { id: 'v2', brand: 'Honda', model: 'Brio', year: 2022 },
        ],
        onlineIds: ['v2'],
      },
    );

    await service.chat({ question: 'berapa kapasitas oli mobil saya?' }, DRIVER);

    expect(retrieve).toHaveBeenCalledWith('berapa kapasitas oli mobil saya?', 'Honda Brio 2022');
  });

  it('forwards history and combines last user message for short follow-up retrieval', async () => {
    const retrieve = vi.fn().mockResolvedValue([
      {
        id: 'c1',
        documentId: 'd1',
        content: 'Harga 250 juta',
        metadata: {},
        documentTitle: 'Dok',
        fileName: 'doc.md',
        score: 0.9,
      },
    ]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ reply: 'Rp 250 juta', sources: [] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const service = createService({ retrieve });
    const history = [
      { role: 'user' as const, content: 'Berapa kapasitas tangki Avanza 2023?' },
      { role: 'assistant' as const, content: '43 liter.' },
    ];

    await service.chat({ question: 'Kalau harganya?', history }, DRIVER);

    expect(retrieve).toHaveBeenCalledWith(
      'Berapa kapasitas tangki Avanza 2023?\nKalau harganya?',
      undefined,
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).history).toEqual(history);
  });

  it('uses only the current question for long new-topic retrieval while still forwarding history', async () => {
    const retrieve = vi.fn().mockResolvedValue([
      {
        id: 'c1',
        documentId: 'd1',
        content: 'isi',
        metadata: {},
        documentTitle: 'Dok',
        fileName: 'doc.md',
        score: 0.9,
      },
    ]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ reply: 'jawaban', sources: [] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const service = createService({ retrieve });
    const history = [
      { role: 'user' as const, content: 'Berapa kapasitas tangki Avanza 2023?' },
      { role: 'assistant' as const, content: '43 liter.' },
    ];
    const question =
      'Bagaimana cara merawat mesin Toyota Avanza 2023 agar tetap awet dan hemat bahan bakar?';

    await service.chat({ question, history }, DRIVER);

    expect(retrieve).toHaveBeenCalledWith(question, undefined);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).history).toEqual(history);
  });

  it('rejects invalid history with 400 before retrieval', async () => {
    const retrieve = vi.fn();
    const service = createService({ retrieve });

    const invalidHistories = [
      [{ role: 'user' as const, content: 'x' }],
      [
        { role: 'assistant' as const, content: 'x' },
        { role: 'user' as const, content: 'y' },
      ],
      [
        { role: 'user' as const, content: 'x' },
        { role: 'user' as const, content: 'y' },
      ],
      Array.from({ length: 10 }, (_, i) => ({
        role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        content: 'x'.repeat(900),
      })),
      [{ role: 'user' as const, content: 'x'.repeat(2001) }, { role: 'assistant' as const, content: 'y' }],
    ];
    for (const history of invalidHistories) {
      await expect(service.chat({ question: 'cek', history }, DRIVER)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(retrieve).not.toHaveBeenCalled();
  });
});
