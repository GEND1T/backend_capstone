import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Role, User, VehicleHealthStatus } from '@prisma/client';
import { Exclude } from 'class-transformer';

export class UserVehicleCountDto {
  @ApiProperty({ example: 2 })
  vehicles: number;
}

export class UserVehicleSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'B 1234 OBD' })
  licensePlate: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  vin: string | null;

  @ApiProperty({ example: 'Toyota' })
  brand: string;

  @ApiProperty({ example: 'Avanza' })
  model: string;

  @ApiProperty({ example: 2022 })
  year: number;

  @ApiProperty({ example: 100 })
  healthScore: number;

  @ApiProperty({ enum: VehicleHealthStatus })
  healthStatus: VehicleHealthStatus;
}

export class UserEntity implements User {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Driver Dummy' })
  name: string;

  @ApiProperty({ example: 'driver@auto.local' })
  email: string;

  @Exclude()
  passwordHash: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: '081234567890' })
  phone: string | null;

  @ApiProperty({ enum: Role, example: Role.DRIVER })
  role: Role;

  @Exclude()
  fcmToken: string | null;

  @ApiProperty({ example: false, description: 'true setelah kode OTP email diverifikasi' })
  emailVerified: boolean;

  @ApiProperty({ example: true, description: 'false jika akun dinonaktifkan oleh admin' })
  isActive: boolean;

  @ApiPropertyOptional({
    type: [String],
    example: ['driver'],
    description: 'Daftar nama role RBAC aktif milik user',
  })
  roles?: string[];

  @ApiPropertyOptional({
    type: [String],
    example: ['vehicle.view.own', 'vehicle.identify'],
    description: 'Daftar permission efektif hasil gabungan seluruh role aktif user',
  })
  permissions?: string[];

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiPropertyOptional({ type: UserVehicleCountDto })
  _count?: { vehicles: number };

  @ApiPropertyOptional({ type: [UserVehicleSummaryDto] })
  vehicles?: UserVehicleSummaryDto[];

  constructor(partial: Partial<UserEntity>) {
    Object.assign(this, partial);
  }
}
