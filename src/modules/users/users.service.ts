import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { GetUsersQueryDto } from './dto/get-users-query.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UserEntity } from './entities/user.entity.js';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: GetUsersQueryDto): Promise<UserEntity[]> {
    const search = query.search?.trim();

    const users = await this.prisma.user.findMany({
      where: {
        ...(query.role ? { role: query.role } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { email: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        _count: {
          select: { vehicles: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return users.map((user) => new UserEntity(user));
  }

  async findOne(id: string, currentUser: AuthenticatedUser): Promise<UserEntity> {
    this.assertAdminOrSelf(id, currentUser);

    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        vehicles: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            licensePlate: true,
            vin: true,
            brand: true,
            model: true,
            year: true,
            healthScore: true,
            healthStatus: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    return new UserEntity(user);
  }

  async update(
    id: string,
    dto: UpdateUserDto,
    currentUser: AuthenticatedUser,
  ): Promise<UserEntity> {
    this.assertAdminOrSelf(id, currentUser);

    const existing = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.fcmToken !== undefined ? { fcmToken: dto.fcmToken } : {}),
      },
    });

    return new UserEntity(updated);
  }

  async remove(id: string, currentUser: AuthenticatedUser): Promise<{ deleted: boolean; id: string }> {
    if (id === currentUser.id) {
      throw new BadRequestException('Admin tidak dapat menghapus akunnya sendiri');
    }

    const existing = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    await this.prisma.user.delete({
      where: { id },
    });

    return { deleted: true, id };
  }

  private assertAdminOrSelf(targetUserId: string, currentUser: AuthenticatedUser): void {
    if (currentUser.role !== Role.ADMIN && currentUser.id !== targetUserId) {
      throw new ForbiddenException('Anda hanya dapat mengakses atau mengubah profil sendiri');
    }
  }
}
