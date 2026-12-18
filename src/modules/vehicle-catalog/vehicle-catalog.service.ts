import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, VehicleVerificationStatus } from '@prisma/client';
import { CaslAbilityFactory, hasUnscopedAccess } from '../../common/casl/casl-ability.factory.js';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { VehicleEntity } from '../vehicles/entities/vehicle.entity.js';
import {
  normalizeVinInput,
  VIN_PREFIX_RULE_REGEX,
} from '../vehicles/services/vin-decoder.constants.js';
import { CreateVehicleCatalogDto } from './dto/create-vehicle-catalog.dto.js';
import { CreateVinPrefixRuleDto } from './dto/create-vin-prefix-rule.dto.js';
import { GetVehicleCatalogsQueryDto } from './dto/get-vehicle-catalogs-query.dto.js';
import { ResolvePendingVinDto } from './dto/resolve-pending-vin.dto.js';
import { UpdateVehicleCatalogDto } from './dto/update-vehicle-catalog.dto.js';
import { VehicleCatalogEntity, VinPrefixRuleEntity } from './entities/vehicle-catalog.entity.js';

@Injectable()
export class VehicleCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly caslAbilityFactory: CaslAbilityFactory,
  ) {}

  async findAll(
    query: GetVehicleCatalogsQueryDto,
    currentUser: AuthenticatedUser,
  ): Promise<VehicleCatalogEntity[]> {
    const ability = this.caslAbilityFactory.createForUser(currentUser);
    const canManageCatalog = hasUnscopedAccess(ability, 'manage', 'VehicleCatalog');

    if (query.includeInactive === true && !canManageCatalog) {
      throw new ForbiddenException(
        'Hanya admin yang diizinkan melihat entri katalog non-aktif',
      );
    }

    const brand = query.brand?.trim();
    const search = query.search?.trim();
    const visionClassName = query.visionClassName?.trim();

    const rows = await this.prisma.vehicleCatalog.findMany({
      where: {
        ...(canManageCatalog && query.includeInactive ? {} : { isActive: true }),
        ...(brand ? { brand: { contains: brand, mode: 'insensitive' } } : {}),
        ...(visionClassName ? { visionClassName } : {}),
        ...(query.fuelType ? { fuelType: query.fuelType } : {}),
        ...(search
          ? {
              OR: [
                { brand: { contains: search, mode: 'insensitive' } },
                { model: { contains: search, mode: 'insensitive' } },
                { variant: { contains: search, mode: 'insensitive' } },
                { visionClassName: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: [{ brand: 'asc' }, { model: 'asc' }, { engineCapacityCc: 'asc' }, { variant: 'asc' }],
    });

    return rows.map((row) => new VehicleCatalogEntity(row));
  }

  async findOne(id: string, currentUser: AuthenticatedUser): Promise<VehicleCatalogEntity> {
    const ability = this.caslAbilityFactory.createForUser(currentUser);
    const canManageCatalog = hasUnscopedAccess(ability, 'manage', 'VehicleCatalog');

    const catalog = await this.prisma.vehicleCatalog.findUnique({
      where: { id },
      ...(canManageCatalog
        ? {
            include: {
              vinRules: {
                orderBy: { vinPrefix: 'asc' },
              },
            },
          }
        : {}),
    });

    if (!catalog || (!canManageCatalog && !catalog.isActive)) {
      throw new NotFoundException(`VehicleCatalog with ID ${id} not found`);
    }

    return new VehicleCatalogEntity(catalog);
  }

  async create(dto: CreateVehicleCatalogDto): Promise<VehicleCatalogEntity> {
    try {
      const created = await this.prisma.vehicleCatalog.create({
        data: {
          brand: dto.brand.trim(),
          model: dto.model.trim(),
          variant: dto.variant.trim(),
          engineCapacityCc: dto.engineCapacityCc,
          ...(dto.fuelType !== undefined ? { fuelType: dto.fuelType } : {}),
          transmission: dto.transmission?.trim() ? dto.transmission.trim() : null,
          visionClassName: dto.visionClassName?.trim() ? dto.visionClassName.trim() : null,
          isActive: dto.isActive ?? true,
        },
      });
      return new VehicleCatalogEntity(created);
    } catch (error) {
      this.handleCatalogUniqueError(error);
    }
  }

  async update(id: string, dto: UpdateVehicleCatalogDto): Promise<VehicleCatalogEntity> {
    const existing = await this.prisma.vehicleCatalog.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`VehicleCatalog with ID ${id} not found`);
    }

    try {
      const updated = await this.prisma.vehicleCatalog.update({
        where: { id },
        data: {
          ...(dto.brand !== undefined ? { brand: dto.brand.trim() } : {}),
          ...(dto.model !== undefined ? { model: dto.model.trim() } : {}),
          ...(dto.variant !== undefined ? { variant: dto.variant.trim() } : {}),
          ...(dto.engineCapacityCc !== undefined
            ? { engineCapacityCc: dto.engineCapacityCc }
            : {}),
          ...(dto.fuelType !== undefined ? { fuelType: dto.fuelType } : {}),
          ...(dto.transmission !== undefined
            ? { transmission: dto.transmission.trim() ? dto.transmission.trim() : null }
            : {}),
          ...(dto.visionClassName !== undefined
            ? {
                visionClassName: dto.visionClassName.trim()
                  ? dto.visionClassName.trim()
                  : null,
              }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });

      return new VehicleCatalogEntity(updated);
    } catch (error) {
      this.handleCatalogUniqueError(error);
    }
  }

  async deactivate(
    id: string,
  ): Promise<{ deactivated: boolean; id: string; isActive: boolean }> {
    const existing = await this.prisma.vehicleCatalog.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`VehicleCatalog with ID ${id} not found`);
    }

    const updated = await this.prisma.vehicleCatalog.update({
      where: { id },
      data: { isActive: false },
      select: { id: true, isActive: true },
    });

    return {
      deactivated: true,
      id: updated.id,
      isActive: updated.isActive,
    };
  }

  async findVinRules(catalogId: string): Promise<VinPrefixRuleEntity[]> {
    const catalog = await this.prisma.vehicleCatalog.findUnique({
      where: { id: catalogId },
      select: { id: true },
    });
    if (!catalog) {
      throw new NotFoundException(`VehicleCatalog with ID ${catalogId} not found`);
    }

    const rules = await this.prisma.vinPrefixRule.findMany({
      where: { catalogId },
      orderBy: { vinPrefix: 'asc' },
    });

    return rules.map((rule) => new VinPrefixRuleEntity(rule));
  }

  async createVinRule(
    catalogId: string,
    dto: CreateVinPrefixRuleDto,
  ): Promise<VinPrefixRuleEntity> {
    const catalog = await this.prisma.vehicleCatalog.findUnique({
      where: { id: catalogId },
      select: { id: true },
    });
    if (!catalog) {
      throw new NotFoundException(`VehicleCatalog with ID ${catalogId} not found`);
    }

    const vinPrefix = this.normalizeAndValidatePrefix(dto.vinPrefix);
    const wmi = vinPrefix.slice(0, 3);

    try {
      const created = await this.prisma.vinPrefixRule.create({
        data: {
          wmi,
          vinPrefix,
          catalogId,
          notes: dto.notes?.trim() ? dto.notes.trim() : null,
          isActive: dto.isActive ?? true,
        },
      });
      return new VinPrefixRuleEntity(created);
    } catch (error) {
      this.handleVinPrefixUniqueError(error, vinPrefix);
    }
  }

  async removeVinRule(ruleId: string): Promise<{ deleted: boolean; id: string }> {
    const existing = await this.prisma.vinPrefixRule.findUnique({
      where: { id: ruleId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`VinPrefixRule with ID ${ruleId} not found`);
    }

    await this.prisma.vinPrefixRule.delete({
      where: { id: ruleId },
    });

    return { deleted: true, id: ruleId };
  }

  async findPendingVehicles(): Promise<VehicleEntity[]> {
    const vehicles = await this.prisma.vehicle.findMany({
      where: { verificationStatus: VehicleVerificationStatus.PENDING_CATALOG },
      include: { owner: true, catalog: true },
      orderBy: { createdAt: 'asc' },
    });

    return vehicles.map((vehicle) => new VehicleEntity(vehicle));
  }

  async resolvePendingVin(dto: ResolvePendingVinDto): Promise<{
    resolvedVehicle: VehicleEntity;
    savedRule: VinPrefixRuleEntity | null;
    batchUpdatedCount: number;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const [vehicle, catalog] = await Promise.all([
        tx.vehicle.findUnique({ where: { id: dto.vehicleId } }),
        tx.vehicleCatalog.findUnique({ where: { id: dto.catalogId } }),
      ]);

      if (!vehicle) {
        throw new NotFoundException(`Vehicle with ID ${dto.vehicleId} not found`);
      }
      if (!catalog) {
        throw new NotFoundException(`VehicleCatalog with ID ${dto.catalogId} not found`);
      }
      if (!catalog.isActive) {
        throw new BadRequestException(
          'Katalog target sedang non-aktif. Aktifkan katalog terlebih dahulu.',
        );
      }

      const normalizedVehicleVin = vehicle.vin ? normalizeVinInput(vehicle.vin) : null;
      let effectivePrefix: string | null = null;
      let savedRuleRecord: VinPrefixRuleEntity | null = null;

      if (dto.saveVinPrefixRule) {
        const rawPrefix = dto.vinPrefix?.trim()
          ? dto.vinPrefix
          : normalizedVehicleVin?.slice(0, 8);

        if (!rawPrefix) {
          throw new BadRequestException(
            'Kendaraan belum memiliki VIN atau vinPrefix belum diisi untuk menyimpan rule',
          );
        }

        effectivePrefix = this.normalizeAndValidatePrefix(rawPrefix);
        if (normalizedVehicleVin && !normalizedVehicleVin.startsWith(effectivePrefix)) {
          throw new BadRequestException(
            `VIN kendaraan (${normalizedVehicleVin}) tidak cocok dengan prefix ${effectivePrefix}`,
          );
        }

        const existingRule = await tx.vinPrefixRule.findUnique({
          where: { vinPrefix: effectivePrefix },
        });

        if (existingRule) {
          if (existingRule.catalogId !== catalog.id) {
            throw new ConflictException(
              `Prefix VIN '${effectivePrefix}' sudah terdaftar pada katalog lain`,
            );
          }

          const shouldUpdate =
            !existingRule.isActive || (dto.notes !== undefined && dto.notes.trim() !== existingRule.notes);
          const resolvedExisting = shouldUpdate
            ? await tx.vinPrefixRule.update({
                where: { id: existingRule.id },
                data: {
                  isActive: true,
                  ...(dto.notes !== undefined
                    ? { notes: dto.notes.trim() ? dto.notes.trim() : null }
                    : {}),
                },
              })
            : existingRule;
          savedRuleRecord = new VinPrefixRuleEntity(resolvedExisting);
        } else {
          try {
            const createdRule = await tx.vinPrefixRule.create({
              data: {
                wmi: effectivePrefix.slice(0, 3),
                vinPrefix: effectivePrefix,
                catalogId: catalog.id,
                notes: dto.notes?.trim() ? dto.notes.trim() : null,
                isActive: true,
              },
            });
            savedRuleRecord = new VinPrefixRuleEntity(createdRule);
          } catch (error) {
            this.handleVinPrefixUniqueError(error, effectivePrefix);
          }
        }
      } else if (dto.vinPrefix?.trim()) {
        effectivePrefix = this.normalizeAndValidatePrefix(dto.vinPrefix);
        if (normalizedVehicleVin && !normalizedVehicleVin.startsWith(effectivePrefix)) {
          throw new BadRequestException(
            `VIN kendaraan (${normalizedVehicleVin}) tidak cocok dengan prefix ${effectivePrefix}`,
          );
        }
      }

      const verifiedUpdateData = {
        catalogId: catalog.id,
        brand: catalog.brand,
        model: catalog.model,
        engineCapacityCc: catalog.engineCapacityCc,
        verificationStatus: VehicleVerificationStatus.VERIFIED,
      };

      const updatedTarget = await tx.vehicle.update({
        where: { id: vehicle.id },
        data: verifiedUpdateData,
        include: { owner: true, catalog: true },
      });

      let batchUpdatedCount = 0;
      const shouldResolveBatch = dto.resolveMatchingPendingVehicles ?? true;
      if (effectivePrefix && shouldResolveBatch) {
        const batchResult = await tx.vehicle.updateMany({
          where: {
            id: { not: vehicle.id },
            verificationStatus: VehicleVerificationStatus.PENDING_CATALOG,
            vin: { startsWith: effectivePrefix, mode: 'insensitive' },
          },
          data: verifiedUpdateData,
        });
        batchUpdatedCount = batchResult.count;
      }

      return {
        resolvedVehicle: new VehicleEntity(updatedTarget),
        savedRule: savedRuleRecord,
        batchUpdatedCount,
      };
    });
  }

  private normalizeAndValidatePrefix(rawPrefix: string): string {
    const normalized = normalizeVinInput(rawPrefix);
    if (!VIN_PREFIX_RULE_REGEX.test(normalized)) {
      throw new BadRequestException(
        'Format vinPrefix harus 4-9 karakter alfanumerik ISO 3779 (tanpa huruf I, O, atau Q)',
      );
    }
    return normalized;
  }

  private handleCatalogUniqueError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException(
        'Kombinasi brand, model, dan variant sudah terdaftar pada katalog kendaraan',
      );
    }
    throw error;
  }

  private handleVinPrefixUniqueError(error: unknown, vinPrefix: string): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException(`Prefix VIN '${vinPrefix}' sudah terdaftar pada katalog lain`);
    }
    throw error;
  }
}
