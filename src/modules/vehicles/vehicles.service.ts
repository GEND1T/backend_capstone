import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma, VehicleVerificationStatus } from '@prisma/client';
import {
  assertCan,
  CaslAbilityFactory,
  hasUnscopedAccess,
  subject,
} from '../../common/casl/casl-ability.factory.js';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { CreateVehicleDto } from './dto/create-vehicle.dto.js';
import { DecodeVinDto, DecodeVinResponseDto } from './dto/decode-vin.dto.js';
import { GetVehiclesQueryDto } from './dto/get-vehicles-query.dto.js';
import { UpdateVehicleDto } from './dto/update-vehicle.dto.js';
import { VehicleEntity } from './entities/vehicle.entity.js';
import {
  decodeVinModelYear,
  normalizeAndValidateVin,
} from './services/vin-decoder.constants.js';
import { VinDecoderService } from './services/vin-decoder.service.js';

@Injectable()
export class VehiclesService {
  private readonly vinDecoder: VinDecoderService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly caslAbilityFactory: CaslAbilityFactory,
    @Optional() vinDecoderService?: VinDecoderService,
  ) {
    this.vinDecoder = vinDecoderService ?? new VinDecoderService(prisma);
  }

  async decodeVin(dto: DecodeVinDto): Promise<DecodeVinResponseDto> {
    return this.vinDecoder.decode(dto.vin);
  }

  async findAll(
    query: GetVehiclesQueryDto,
    currentUser: AuthenticatedUser,
  ): Promise<VehicleEntity[]> {
    const search = query.search?.trim();
    const ability = this.caslAbilityFactory.createForUser(currentUser);
    const canViewAll = hasUnscopedAccess(ability, 'view', 'Vehicle');

    if (!canViewAll) {
      assertCan(ability, 'view', subject('Vehicle', { userId: currentUser.id }));
    }

    const effectiveUserId = canViewAll ? query.userId : currentUser.id;

    const vehicles = await this.prisma.vehicle.findMany({
      where: {
        ...(effectiveUserId ? { userId: effectiveUserId } : {}),
        ...(query.healthStatus ? { healthStatus: query.healthStatus } : {}),
        ...(search
          ? {
              OR: [
                { licensePlate: { contains: search, mode: 'insensitive' } },
                { brand: { contains: search, mode: 'insensitive' } },
                { model: { contains: search, mode: 'insensitive' } },
                { vin: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: { owner: true, catalog: true },
      orderBy: { createdAt: 'desc' },
    });

    return vehicles.map((vehicle) => new VehicleEntity(vehicle));
  }

  async findOne(id: string, currentUser: AuthenticatedUser): Promise<VehicleEntity> {
    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id },
      include: { owner: true, catalog: true },
    });

    if (!vehicle) {
      throw new NotFoundException(`Vehicle with ID ${id} not found`);
    }

    const ability = this.caslAbilityFactory.createForUser(currentUser);
    assertCan(
      ability,
      'view',
      subject('Vehicle', { userId: vehicle.userId }),
      'Anda tidak memiliki akses ke kendaraan milik pengguna lain',
    );

    return new VehicleEntity(vehicle);
  }

  async create(dto: CreateVehicleDto, currentUser: AuthenticatedUser): Promise<VehicleEntity> {
    const ability = this.caslAbilityFactory.createForUser(currentUser);
    const canCreateAny = hasUnscopedAccess(ability, 'create', 'Vehicle');
    const targetUserId = dto.userId ?? currentUser.id;

    assertCan(
      ability,
      'create',
      subject('Vehicle', { userId: targetUserId }),
      'Anda tidak diizinkan mendaftarkan kendaraan atas nama pengguna lain',
    );

    if (canCreateAny && dto.userId) {
      const ownerExists = await this.prisma.user.findUnique({
        where: { id: dto.userId },
        select: { id: true },
      });
      if (!ownerExists) {
        throw new NotFoundException(`User with ID ${dto.userId} not found`);
      }
    }

    const normalizedVin =
      dto.vin !== undefined && dto.vin.trim().length > 0
        ? normalizeAndValidateVin(dto.vin)
        : null;

    let resolvedCatalogId: string | null = null;
    let resolvedBrand: string;
    let resolvedModel: string;
    let resolvedYear: number;
    let resolvedEngineCapacityCc: number | null;
    let resolvedStatus: VehicleVerificationStatus = VehicleVerificationStatus.VERIFIED;

    if (dto.catalogId) {
      // Mode 1 (Priority): Official VehicleCatalog locks brand, model, and engineCapacityCc
      const catalog = await this.prisma.vehicleCatalog.findUnique({
        where: { id: dto.catalogId },
      });
      if (!catalog) {
        throw new NotFoundException(`VehicleCatalog with ID ${dto.catalogId} not found`);
      }
      if (!catalog.isActive) {
        throw new BadRequestException(
          'Entri katalog kendaraan tidak aktif dan tidak dapat dipilih',
        );
      }

      const yearFromInputOrVin =
        dto.year ?? (normalizedVin ? decodeVinModelYear(normalizedVin) : null);
      if (yearFromInputOrVin === null) {
        throw new BadRequestException(
          'Tahun produksi (year) wajib diisi untuk pendaftaran berbasis katalog',
        );
      }

      resolvedCatalogId = catalog.id;
      resolvedBrand = catalog.brand;
      resolvedModel = catalog.model;
      resolvedYear = yearFromInputOrVin;
      resolvedEngineCapacityCc = catalog.engineCapacityCc;
      resolvedStatus = VehicleVerificationStatus.VERIFIED;
    } else if (normalizedVin) {
      // Mode 2: Hybrid VIN Decode fallback (no catalogId)
      const decoded = await this.vinDecoder.decode(normalizedVin);
      const yearFromInputOrVin = dto.year ?? decoded.decodedYear;
      if (yearFromInputOrVin === null) {
        throw new BadRequestException(
          'Tahun produksi tidak dapat dideteksi dari VIN; harap isi field year',
        );
      }
      resolvedYear = yearFromInputOrVin;

      if (decoded.matchType === 'EXACT_CATALOG' && decoded.catalog) {
        resolvedCatalogId = decoded.catalog.id;
        resolvedBrand = decoded.catalog.brand;
        resolvedModel = decoded.catalog.model;
        resolvedEngineCapacityCc = decoded.catalog.engineCapacityCc;
        resolvedStatus = VehicleVerificationStatus.VERIFIED;
      } else if (decoded.matchType === 'EXTERNAL_API' && decoded.brand && decoded.model) {
        if (decoded.catalog) {
          resolvedCatalogId = decoded.catalog.id;
          resolvedBrand = decoded.catalog.brand;
          resolvedModel = decoded.catalog.model;
          resolvedEngineCapacityCc = decoded.catalog.engineCapacityCc;
          resolvedStatus = VehicleVerificationStatus.VERIFIED;
        } else {
          resolvedCatalogId = null;
          resolvedBrand = decoded.brand;
          resolvedModel = decoded.model;
          resolvedEngineCapacityCc = decoded.engineCapacityCc ?? dto.engineCapacityCc ?? null;
          resolvedStatus = VehicleVerificationStatus.PENDING_CATALOG;
        }
      } else {
        // Strictly ignore free-text dto.brand / dto.model on PARTIAL_WMI / UNRESOLVED VIN registrations
        resolvedCatalogId = null;
        resolvedBrand = decoded.brand ?? 'Unknown';
        resolvedModel = 'Pending Verification';
        resolvedEngineCapacityCc = null;
        resolvedStatus = VehicleVerificationStatus.PENDING_CATALOG;
      }
    } else {
      // Mode 3: Legacy backward-compatible transition payload
      const brand = dto.brand?.trim();
      const model = dto.model?.trim();
      if (!brand || !model || dto.year === undefined) {
        throw new BadRequestException(
          'Harap sertakan catalogId, vin yang valid, atau lengkapi brand, model, dan year',
        );
      }

      resolvedCatalogId = null;
      resolvedBrand = brand;
      resolvedModel = model;
      resolvedYear = dto.year;
      resolvedEngineCapacityCc = dto.engineCapacityCc ?? null;
      resolvedStatus = VehicleVerificationStatus.VERIFIED;
    }

    try {
      const created = await this.prisma.vehicle.create({
        data: {
          userId: targetUserId,
          catalogId: resolvedCatalogId,
          licensePlate: dto.licensePlate.trim().toUpperCase(),
          vin: normalizedVin,
          brand: resolvedBrand,
          model: resolvedModel,
          year: resolvedYear,
          engineCapacityCc: resolvedEngineCapacityCc,
          verificationStatus: resolvedStatus,
          currentOdometerKm: dto.currentOdometerKm ?? 0,
        },
        include: { owner: true, catalog: true },
      });

      return new VehicleEntity(created);
    } catch (error) {
      this.handleUniqueConstraintError(error);
    }
  }

  async update(
    id: string,
    dto: UpdateVehicleDto,
    currentUser: AuthenticatedUser,
  ): Promise<VehicleEntity> {
    const existing = await this.prisma.vehicle.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`Vehicle with ID ${id} not found`);
    }

    const ability = this.caslAbilityFactory.createForUser(currentUser);
    assertCan(
      ability,
      'edit',
      subject('Vehicle', { userId: existing.userId }),
      'Anda tidak memiliki akses ke kendaraan milik pengguna lain',
    );

    const canEditAny = hasUnscopedAccess(ability, 'edit', 'Vehicle');
    if (!canEditAny && dto.userId !== undefined && dto.userId !== existing.userId) {
      throw new ForbiddenException('Driver tidak diizinkan memindahkan kepemilikan kendaraan');
    }

    if (canEditAny && dto.userId && dto.userId !== existing.userId) {
      const targetUser = await this.prisma.user.findUnique({
        where: { id: dto.userId },
        select: { id: true },
      });
      if (!targetUser) {
        throw new NotFoundException(`User with ID ${dto.userId} not found`);
      }
    }

    const normalizedVinUpdate =
      dto.vin !== undefined
        ? dto.vin.trim().length > 0
          ? normalizeAndValidateVin(dto.vin)
          : null
        : undefined;

    let catalogLockedFields:
      | {
          catalogId: string;
          brand: string;
          model: string;
          engineCapacityCc: number;
          verificationStatus: VehicleVerificationStatus;
        }
      | undefined;

    if (dto.catalogId !== undefined) {
      const catalog = await this.prisma.vehicleCatalog.findUnique({
        where: { id: dto.catalogId },
      });
      if (!catalog) {
        throw new NotFoundException(`VehicleCatalog with ID ${dto.catalogId} not found`);
      }
      if (!catalog.isActive) {
        throw new BadRequestException(
          'Entri katalog kendaraan tidak aktif dan tidak dapat dipilih',
        );
      }
      catalogLockedFields = {
        catalogId: catalog.id,
        brand: catalog.brand,
        model: catalog.model,
        engineCapacityCc: catalog.engineCapacityCc,
        verificationStatus: VehicleVerificationStatus.VERIFIED,
      };
    }

    try {
      const updated = await this.prisma.vehicle.update({
        where: { id },
        data: {
          ...(dto.licensePlate !== undefined
            ? { licensePlate: dto.licensePlate.trim().toUpperCase() }
            : {}),
          ...(normalizedVinUpdate !== undefined ? { vin: normalizedVinUpdate } : {}),
          ...(catalogLockedFields
            ? catalogLockedFields
            : {
                ...(dto.brand !== undefined ? { brand: dto.brand.trim() } : {}),
                ...(dto.model !== undefined ? { model: dto.model.trim() } : {}),
                ...(dto.engineCapacityCc !== undefined
                  ? { engineCapacityCc: dto.engineCapacityCc }
                  : {}),
              }),
          ...(dto.year !== undefined ? { year: dto.year } : {}),
          ...(dto.currentOdometerKm !== undefined
            ? { currentOdometerKm: dto.currentOdometerKm }
            : {}),
          ...(canEditAny && dto.userId !== undefined ? { userId: dto.userId } : {}),
        },
        include: { owner: true, catalog: true },
      });

      return new VehicleEntity(updated);
    } catch (error) {
      this.handleUniqueConstraintError(error);
    }
  }

  async remove(id: string, currentUser: AuthenticatedUser): Promise<{ deleted: boolean; id: string }> {
    const existing = await this.prisma.vehicle.findUnique({
      where: { id },
      select: { id: true, userId: true },
    });
    if (!existing) {
      throw new NotFoundException(`Vehicle with ID ${id} not found`);
    }

    const ability = this.caslAbilityFactory.createForUser(currentUser);
    assertCan(
      ability,
      'delete',
      subject('Vehicle', { userId: existing.userId }),
      'Anda tidak memiliki akses ke kendaraan milik pengguna lain',
    );

    await this.prisma.vehicle.delete({
      where: { id },
    });

    return { deleted: true, id };
  }

  private handleUniqueConstraintError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('Plat nomor atau VIN kendaraan sudah terdaftar');
    }
    throw error;
  }
}
