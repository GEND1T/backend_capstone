import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { CreateVehicleDto } from './dto/create-vehicle.dto.js';
import { GetVehiclesQueryDto } from './dto/get-vehicles-query.dto.js';
import { UpdateVehicleDto } from './dto/update-vehicle.dto.js';
import { VehicleEntity } from './entities/vehicle.entity.js';

@Injectable()
export class VehiclesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(
    query: GetVehiclesQueryDto,
    currentUser: AuthenticatedUser,
  ): Promise<VehicleEntity[]> {
    const search = query.search?.trim();
    const effectiveUserId = currentUser.role === Role.ADMIN ? query.userId : currentUser.id;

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
              ],
            }
          : {}),
      },
      include: { owner: true },
      orderBy: { createdAt: 'desc' },
    });

    return vehicles.map((vehicle) => new VehicleEntity(vehicle));
  }

  async findOne(id: string, currentUser: AuthenticatedUser): Promise<VehicleEntity> {
    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id },
      include: { owner: true },
    });

    if (!vehicle) {
      throw new NotFoundException(`Vehicle with ID ${id} not found`);
    }

    this.assertOwnerOrAdmin(vehicle.userId, currentUser);
    return new VehicleEntity(vehicle);
  }

  async create(dto: CreateVehicleDto, currentUser: AuthenticatedUser): Promise<VehicleEntity> {
    const targetUserId =
      currentUser.role === Role.ADMIN && dto.userId ? dto.userId : currentUser.id;

    if (currentUser.role === Role.ADMIN && dto.userId) {
      const ownerExists = await this.prisma.user.findUnique({
        where: { id: dto.userId },
        select: { id: true },
      });
      if (!ownerExists) {
        throw new NotFoundException(`User with ID ${dto.userId} not found`);
      }
    }

    try {
      const created = await this.prisma.vehicle.create({
        data: {
          userId: targetUserId,
          licensePlate: dto.licensePlate.trim().toUpperCase(),
          vin: dto.vin?.trim() ? dto.vin.trim().toUpperCase() : null,
          brand: dto.brand.trim(),
          model: dto.model.trim(),
          year: dto.year,
          engineCapacityCc: dto.engineCapacityCc ?? null,
          currentOdometerKm: dto.currentOdometerKm ?? 0,
        },
        include: { owner: true },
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

    this.assertOwnerOrAdmin(existing.userId, currentUser);

    if (
      currentUser.role !== Role.ADMIN &&
      dto.userId !== undefined &&
      dto.userId !== existing.userId
    ) {
      throw new ForbiddenException('Driver tidak diizinkan memindahkan kepemilikan kendaraan');
    }

    if (currentUser.role === Role.ADMIN && dto.userId && dto.userId !== existing.userId) {
      const targetUser = await this.prisma.user.findUnique({
        where: { id: dto.userId },
        select: { id: true },
      });
      if (!targetUser) {
        throw new NotFoundException(`User with ID ${dto.userId} not found`);
      }
    }

    try {
      const updated = await this.prisma.vehicle.update({
        where: { id },
        data: {
          ...(dto.licensePlate !== undefined
            ? { licensePlate: dto.licensePlate.trim().toUpperCase() }
            : {}),
          ...(dto.vin !== undefined
            ? { vin: dto.vin.trim() ? dto.vin.trim().toUpperCase() : null }
            : {}),
          ...(dto.brand !== undefined ? { brand: dto.brand.trim() } : {}),
          ...(dto.model !== undefined ? { model: dto.model.trim() } : {}),
          ...(dto.year !== undefined ? { year: dto.year } : {}),
          ...(dto.engineCapacityCc !== undefined
            ? { engineCapacityCc: dto.engineCapacityCc }
            : {}),
          ...(dto.currentOdometerKm !== undefined
            ? { currentOdometerKm: dto.currentOdometerKm }
            : {}),
          ...(currentUser.role === Role.ADMIN && dto.userId !== undefined
            ? { userId: dto.userId }
            : {}),
        },
        include: { owner: true },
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

    this.assertOwnerOrAdmin(existing.userId, currentUser);

    await this.prisma.vehicle.delete({
      where: { id },
    });

    return { deleted: true, id };
  }

  private assertOwnerOrAdmin(ownerUserId: string, currentUser: AuthenticatedUser): void {
    if (currentUser.role !== Role.ADMIN && ownerUserId !== currentUser.id) {
      throw new ForbiddenException('Anda tidak memiliki akses ke kendaraan milik pengguna lain');
    }
  }

  private handleUniqueConstraintError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('Plat nomor atau VIN kendaraan sudah terdaftar');
    }
    throw error;
  }
}
