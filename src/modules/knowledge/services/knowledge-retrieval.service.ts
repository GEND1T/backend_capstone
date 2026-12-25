import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { KNOWLEDGE_RETRIEVAL_DEFAULTS } from '../knowledge.constants.js';
import { EmbeddingService } from './embedding.service.js';

export interface VehicleMeta {
  merek: string;
  model: string;
  tahun: string;
}

export interface RetrievedKnowledgeChunk {
  id: string;
  documentId: string;
  content: string;
  metadata: Record<string, unknown>;
  documentTitle: string;
  fileName: string | null;
  score: number;
}

interface RawChunkRow {
  id: string;
  documentId: string;
  content: string;
  metadata: unknown;
  documentTitle: string;
  fileName: string | null;
  score: number | string;
}

const COMPARE_CUES = /\b(atau|vs\.?|versus|bandingkan|dibanding(?:kan)?|bedanya?)\b/i;
const GLOSSARY_Q_RE =
  /^(?:apa\s+itu|apa\s+arti(?:nya)?|apa\s+yang\s+dimaksud(?:\s+dengan)?|jelaskan|definisi|maksud)\s+(.+?)[?.!]*$/i;

@Injectable()
export class KnowledgeRetrievalService {
  private readonly logger = new Logger(KnowledgeRetrievalService.name);
  private vehicleCache: VehicleMeta[] | null = null;
  private glossaryCache: string[] | null = null;
  private lastCacheRefresh = 0;
  private readonly CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly embeddingService: EmbeddingService,
  ) {}

  async retrieve(question: string, carModel?: string): Promise<RetrievedKnowledgeChunk[]> {
    const trimmedQuestion = question.trim();
    if (!trimmedQuestion) {
      return [];
    }

    const [vehicles, glossaryTerms] = await Promise.all([
      this.getVehiclesWithCache(),
      this.getGlossaryTermsWithCache(),
    ]);

    const matched = this.resolveMatchedVehicles(trimmedQuestion, carModel, vehicles);
    const queryText = this.buildSearchQuery(trimmedQuestion, carModel, matched, glossaryTerms);
    const topK = this.resolveNumber(
      this.configService.get('KNOWLEDGE_TOP_K'),
      KNOWLEDGE_RETRIEVAL_DEFAULTS.TOP_K,
      1,
      50,
    );
    // Matched vehicle already narrows to its chunks; take all of them so a
    // threshold or top-k cut cannot drop spec rows like "Kapasitas Tangki BBM".
    const limit =
      matched.length > 0
        ? KNOWLEDGE_RETRIEVAL_DEFAULTS.MAX_K * matched.length
        : topK;
    const minScore = this.resolveNumber(
      this.configService.get('KNOWLEDGE_MIN_SCORE'),
      KNOWLEDGE_RETRIEVAL_DEFAULTS.MIN_SCORE,
      0,
      1,
    );

    let vector: number[];
    try {
      vector = await this.embeddingService.embedQuery(queryText);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Gagal embedding query: ${message}`);
      throw error;
    }

    const vectorLiteral = `[${vector.join(',')}]`;
    const filters: Prisma.Sql[] = [
      Prisma.sql`c.embedding IS NOT NULL`,
      Prisma.sql`d.status = 'READY'`,
    ];

    if (matched.length > 0) {
      const vehicleConditions = matched.map(
        (vehicle) =>
          Prisma.sql`(c.metadata->>'model' = ${vehicle.model} AND c.metadata->>'tahun' = ${vehicle.tahun})`,
      );
      filters.push(Prisma.sql`(${Prisma.join(vehicleConditions, ' OR ')})`);
    }
    if (matched.length === 0 && minScore > 0) {
      filters.push(
        Prisma.sql`(1 - (c.embedding <=> ${vectorLiteral}::vector)) >= ${minScore}`,
      );
    }

    const query = Prisma.sql`
      SELECT
        c.id,
        c.document_id AS "documentId",
        c.content,
        c.metadata,
        d.title AS "documentTitle",
        d.file_name AS "fileName",
        1 - (c.embedding <=> ${vectorLiteral}::vector) AS score
      FROM "knowledge_chunks" c
      JOIN "knowledge_documents" d ON d.id = c.document_id
      WHERE ${Prisma.join(filters, ' AND ')}
      ORDER BY c.embedding <=> ${vectorLiteral}::vector
      LIMIT ${limit}
    `;

    const rows = await this.prisma.$queryRaw<RawChunkRow[]>(query);
    return rows.map((row) => ({
      id: row.id,
      documentId: row.documentId,
      content: row.content,
      metadata:
        row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : {},
      documentTitle: row.documentTitle,
      fileName: row.fileName,
      score: Number(row.score),
    }));
  }

  private async loadVehicles(): Promise<VehicleMeta[]> {
    const rows = await this.prisma.$queryRaw<VehicleMeta[]>`
      SELECT DISTINCT
        metadata->>'merek' AS merek,
        metadata->>'model' AS model,
        metadata->>'tahun' AS tahun
      FROM "knowledge_chunks"
      WHERE metadata->>'merek' IS NOT NULL
        AND metadata->>'model' IS NOT NULL
        AND metadata->>'tahun' IS NOT NULL
    `;
    return rows.filter((row) => row.merek && row.model && row.tahun);
  }

  private async loadGlossaryTerms(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ istilah: string }>>`
      SELECT DISTINCT metadata->>'istilah' AS istilah
      FROM "knowledge_chunks"
      WHERE metadata->>'istilah' IS NOT NULL
    `;
    return rows.map((row) => row.istilah).filter(Boolean);
  }

  private resolveMatchedVehicles(
    question: string,
    carModel: string | undefined,
    vehicles: VehicleMeta[],
  ): VehicleMeta[] {
    const lookupText = carModel?.trim() || question;
    const matched = matchVehicles(lookupText, vehicles);
    if (matched.length === 0 || !COMPARE_CUES.test(question)) {
      return matched;
    }

    const modelKeys = new Set(matched.map((vehicle) => `${vehicle.merek}\u0000${vehicle.model}`));
    return vehicles.filter((vehicle) => modelKeys.has(`${vehicle.merek}\u0000${vehicle.model}`));
  }

  private buildSearchQuery(
    question: string,
    carModel: string | undefined,
    matched: VehicleMeta[],
    glossaryTerms: string[],
  ): string {
    const parts = [question];
    const trimmedCarModel = carModel?.trim();
    if (trimmedCarModel) {
      parts.push(`Mobil: ${trimmedCarModel}`);
    }
    for (const vehicle of matched) {
      parts.push(`Mobil: ${vehicle.merek} ${vehicle.model} ${vehicle.tahun}`);
    }

    const glossaryHit = GLOSSARY_Q_RE.exec(question);
    if (glossaryHit) {
      const asked = glossaryHit[1].trim().toLowerCase();
      const term = glossaryTerms.find((item) => item.toLowerCase() === asked);
      if (term) {
        parts.push(`Istilah: apa itu ${term}?`);
      }
    }

    return parts.join('\n');
  }

  private resolveNumber(value: unknown, fallback: number, min: number, max: number): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      return fallback;
    }
    return Math.min(Math.max(parsed, min), max);
  }

  private async getVehiclesWithCache(): Promise<VehicleMeta[]> {
    const now = Date.now();
    if (
      this.vehicleCache !== null &&
      now - this.lastCacheRefresh < this.CACHE_TTL_MS
    ) {
      return this.vehicleCache;
    }
    this.vehicleCache = await this.loadVehicles();
    this.lastCacheRefresh = now;
    return this.vehicleCache;
  }

  private async getGlossaryTermsWithCache(): Promise<string[]> {
    const now = Date.now();
    if (
      this.glossaryCache !== null &&
      now - this.lastCacheRefresh < this.CACHE_TTL_MS
    ) {
      return this.glossaryCache;
    }
    this.glossaryCache = await this.loadGlossaryTerms();
    this.lastCacheRefresh = now;
    return this.glossaryCache;
  }
}

export function matchVehicles(text: string | undefined, vehicles: VehicleMeta[]): VehicleMeta[] {
  if (!text) {
    return [];
  }
  const tokens = new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const matched = vehicles.filter((vehicle) =>
    [...tokens].some((token) =>
      tokenMatchesModel(token, vehicle.model.toLowerCase().split(/\s+/)),
    ),
  );
  const years = new Set([...tokens].filter((token) => /^20\d{2}$/.test(token)));
  return years.size > 0 ? matched.filter((vehicle) => years.has(vehicle.tahun)) : matched;
}

function tokenMatchesModel(token: string, modelTokens: string[]): boolean {
  for (const modelToken of modelTokens) {
    if (token === modelToken) {
      return true;
    }
    if (token.length >= 4 && modelToken.length >= 4) {
      const maxLength = Math.max(token.length, modelToken.length);
      const distance = levenshtein(token, modelToken);
      if (1 - distance / maxLength >= 0.8) {
        return true;
      }
    }
  }
  return false;
}

function levenshtein(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = previous[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + cost);
      diagonal = temp;
    }
  }
  return previous[b.length];
}
