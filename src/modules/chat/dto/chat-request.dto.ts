import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class ChatHistoryMessageDto {
  @ApiProperty({ enum: ['user', 'assistant'] })
  @IsIn(['user', 'assistant'])
  role: 'user' | 'assistant';

  @ApiProperty({ minLength: 1, maxLength: 2000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  content: string;
}

export class ChatRequestDto {
  @ApiProperty({
    example: 'Berapa kapasitas tangki bahan bakar Toyota Avanza 1.3 E MT (2023)?',
    maxLength: 2000,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  question: string;

  @ApiPropertyOptional({
    type: [ChatHistoryMessageDto],
    description:
      'Riwayat percakapan sebelumnya, urut lama ke baru (maks 10 pesan, total 8000 karakter)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ChatHistoryMessageDto)
  history?: ChatHistoryMessageDto[];

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'ID kendaraan milik user yang login. Jika diisi, backend memakai merek/model/tahun kendaraan ini dan mengabaikan carModel.',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({
    example: 'Toyota Avanza 1.3 E MT (2023)',
    description:
      'Fallback profil mobil jika vehicleId tidak dikirim dan kendaraan aktif user tidak dapat ditentukan otomatis',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  carModel?: string;

  @ApiPropertyOptional({ example: 'P0102', description: 'Kode DTC hasil scan' })
  @IsOptional()
  @IsString()
  @Matches(/^[PBCU][0-9A-Fa-f]{4}$/, {
    message: 'dtcCode harus berupa kode DTC valid, mis. P0102',
  })
  dtcCode?: string;

  @ApiPropertyOptional({ example: 'Pelumasan/Oli', description: 'Status anomali ML' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  mlStatus?: string;

  @ApiPropertyOptional({
    description: 'Data sensor OBD-II (maksimal 20 parameter)',
    type: Object,
    example: { RPM: 720, ECT: 90 },
  })
  @IsOptional()
  @IsObject()
  sensorData?: Record<string, number>;
}
