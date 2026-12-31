import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  assertCan,
  CaslAbilityFactory,
  subject,
} from '../../common/casl/casl-ability.factory.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { ChatRequestDto, type ChatHistoryMessageDto } from './dto/chat-request.dto.js';
import { ChatResponseDto, ChatSourceDto } from './dto/chat-response.dto.js';
import { KnowledgeRetrievalService } from '../knowledge/services/knowledge-retrieval.service.js';

interface ChatbotAnswer {
  reply?: unknown;
  sources?: unknown;
}

const REFUSAL_REPLY =
  'Maaf, informasi tersebut tidak tersedia di basis pengetahuan AUTO.';
const CHATBOT_TIMEOUT_MS = 30_000;
const CHATBOT_RETRY_COUNT = 2;
const CHATBOT_RETRY_DELAY_MS = 500;

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly chatbotBaseUrl: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly retrievalService: KnowledgeRetrievalService,
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly caslAbilityFactory: CaslAbilityFactory,
  ) {
    this.chatbotBaseUrl = (
      this.configService.get<string>('CHATBOT_SERVICE_URL') || 'http://localhost:8000'
    ).replace(/\/+$/, '');
  }

  async chat(dto: ChatRequestDto, currentUser: AuthenticatedUser): Promise<ChatResponseDto> {
    if (dto.sensorData && Object.keys(dto.sensorData).length > 20) {
      throw new BadRequestException('sensorData maksimal 20 parameter');
    }

    this.validateHistory(dto.history);

    const carModel = await this.resolveCarModel(dto, currentUser);
    const lastUserMessage = [...(dto.history ?? [])]
      .reverse()
      .find((item) => item.role === 'user')?.content;
    const isShort = dto.question.trim().split(/\s+/).filter(Boolean).length <= 6;
    const hasReferenceCue =
      /\b\w+nya\b|\b(itu|tadi|kalau)\b|bagaimana dengan/i.test(dto.question);
    const retrievalQuery =
      lastUserMessage && (isShort || hasReferenceCue)
        ? `${lastUserMessage}\n${dto.question}`
        : dto.question;
    const chunks = await this.retrievalService.retrieve(retrievalQuery, carModel);
    if (chunks.length === 0) {
      return { reply: REFUSAL_REPLY, sources: [] };
    }

    const payload = {
      question: dto.question,
      history: dto.history ?? [],
      car_model: carModel,
      dtc_code: dto.dtcCode?.toUpperCase(),
      ml_status: dto.mlStatus,
      sensor_data: dto.sensorData,
      documents: chunks.map((chunk) => ({
        judul_utama:
          typeof chunk.metadata.judul_utama === 'string' && chunk.metadata.judul_utama.trim()
            ? chunk.metadata.judul_utama
            : chunk.documentTitle,
        sub_bagian:
          typeof chunk.metadata.sub_bagian === 'string' ? chunk.metadata.sub_bagian : undefined,
        source:
          typeof chunk.metadata.source === 'string' && chunk.metadata.source.trim()
            ? chunk.metadata.source
            : chunk.fileName || chunk.documentTitle,
        content: chunk.content,
      })),
    };

    let response: Response;
    try {
      response = await this.retryFetch(
        `${this.chatbotBaseUrl}/answer`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Request-ID': this.generateRequestId(),
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(CHATBOT_TIMEOUT_MS),
        },
        CHATBOT_RETRY_COUNT,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Gagal menghubungi chatbot (${this.chatbotBaseUrl}): ${message}`);
      throw new ServiceUnavailableException(
        'Layanan chatbot sedang tidak tersedia, coba lagi beberapa saat',
      );
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      this.logger.warn(`Chatbot merespons ${response.status}: ${detail.slice(0, 500)}`);
      if (response.status === 400 || response.status === 422) {
        throw new BadRequestException(
          'Permintaan chat tidak valid atau fitur diagnostik belum aktif',
        );
      }
      throw new ServiceUnavailableException(
        'Layanan chatbot sedang tidak tersedia, coba lagi beberapa saat',
      );
    }

    const body = (await response.json().catch(() => null)) as ChatbotAnswer | null;
    if (!body || typeof body.reply !== 'string') {
      this.logger.error('Respons chatbot tidak memiliki field reply yang valid');
      throw new ServiceUnavailableException(
        'Layanan chatbot mengembalikan respons yang tidak valid',
      );
    }

    const sources: ChatSourceDto[] = Array.isArray(body.sources)
      ? body.sources
          .filter(
            (item): item is { judul_utama: unknown; source: unknown } =>
              Boolean(item) && typeof item === 'object',
          )
          .map((item) => ({
            judul_utama: this.formatSourceField(item.judul_utama),
            source: this.formatSourceField(item.source),
          }))
      : [];

    return { reply: body.reply, sources };
  }

  private validateHistory(history?: ChatHistoryMessageDto[]): void {
    if (!history || history.length === 0) {
      return;
    }
    if (history.length > 10) {
      throw new BadRequestException('history maksimal 10 pesan');
    }
    let expectedRole: 'user' | 'assistant' = 'user';
    let totalChars = 0;
    for (const item of history) {
      if (
        typeof item.content !== 'string' ||
        item.content.length < 1 ||
        item.content.length > 2000
      ) {
        throw new BadRequestException('konten history harus 1-2000 karakter');
      }
      if (item.role !== expectedRole) {
        throw new BadRequestException(
          'history harus mulai dari user, berselang-seling user/assistant, dan berakhir assistant',
        );
      }
      totalChars += item.content.length;
      expectedRole = expectedRole === 'user' ? 'assistant' : 'user';
    }
    if (history[history.length - 1].role !== 'assistant') {
      throw new BadRequestException(
        'history harus mulai dari user, berselang-seling user/assistant, dan berakhir assistant',
      );
    }
    if (totalChars > 8000) {
      throw new BadRequestException('total panjang history maksimal 8000 karakter');
    }
  }

  private async resolveCarModel(
    dto: ChatRequestDto,
    currentUser: AuthenticatedUser,
  ): Promise<string | undefined> {
    if (dto.vehicleId) {
      const vehicle = await this.prisma.vehicle.findUnique({
        where: { id: dto.vehicleId },
        select: { id: true, userId: true, brand: true, model: true, year: true },
      });
      if (!vehicle) {
        throw new NotFoundException(`Vehicle with ID ${dto.vehicleId} not found`);
      }
      const ability = this.caslAbilityFactory.createForUser(currentUser);
      assertCan(
        ability,
        'view',
        subject('Vehicle', { userId: vehicle.userId }),
        'Anda tidak memiliki izin untuk mengakses kendaraan milik pengguna lain',
      );
      return this.formatVehicle(vehicle);
    }

    const vehicles = await this.prisma.vehicle.findMany({
      where: { userId: currentUser.id },
      select: { id: true, brand: true, model: true, year: true },
    });
    if (vehicles.length > 0) {
      if (vehicles.length === 1) {
        return this.formatVehicle(vehicles[0]);
      }
      const onlineVehicleIds = new Set(await this.redisService.getOnlineVehicleIds());
      const onlineVehicles = vehicles.filter((vehicle) => onlineVehicleIds.has(vehicle.id));
      if (onlineVehicles.length === 1) {
        return this.formatVehicle(onlineVehicles[0]);
      }
    }

    const fallback = dto.carModel?.trim();
    return fallback || undefined;
  }

  private formatVehicle(vehicle: { brand: string; model: string; year: number }): string {
    return `${vehicle.brand} ${vehicle.model} ${vehicle.year}`;
  }

  private formatSourceField(value: unknown): string {
    if (typeof value === 'string') {
      return value;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    return '-';
  }

  private generateRequestId(): string {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
  }

  private async retryFetch(
    url: string,
    options: RequestInit,
    maxRetries: number,
  ): Promise<Response> {
    let lastError: Error | undefined;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await fetch(url, options);
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (attempt < maxRetries) {
          await new Promise((resolve) =>
            setTimeout(resolve, CHATBOT_RETRY_DELAY_MS * attempt),
          );
        }
      }
    }
    throw lastError;
  }
}
