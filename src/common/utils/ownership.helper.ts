import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import type { PrismaService } from '../../core/prisma/prisma.service.js';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface.js';

/**
 * Ensures the authenticated user is either ADMIN or the owner of the vehicle/resource.
 */
export function assertOwnerOrAdmin(ownerUserId: string, currentUser: AuthenticatedUser): void {
  if (currentUser.role !== Role.ADMIN && ownerUserId !== currentUser.id) {
    throw new ForbiddenException('Anda tidak memiliki izin untuk mengakses kendaraan milik pengguna lain');
  }
}

/**
 * Fetches a vehicle and verifies ownership when currentUser is provided.
 */
export async function findVehicleAndAssertAccess(
  prisma: PrismaService,
  vehicleId: string,
  currentUser?: AuthenticatedUser,
): Promise<{ id: string; userId: string }> {
  const vehicle = await prisma.vehicle.findUnique({
    where: { id: vehicleId },
    select: { id: true, userId: true },
  });

  if (!vehicle) {
    throw new NotFoundException(`Vehicle with ID ${vehicleId} not found`);
  }

  if (currentUser) {
    assertOwnerOrAdmin(vehicle.userId, currentUser);
  }

  return vehicle;
}
