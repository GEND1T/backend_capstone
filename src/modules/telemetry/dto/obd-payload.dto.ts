import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';

/**
 * Validated OBD-II telemetry payload representing a single sensor snapshot.
 */
export class ObdPayloadDto {
  @ApiProperty({
    format: 'uuid',
    description: 'UUID kendaraan target',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsUUID()
  vehicleId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'UUID sesi perjalanan aktif (opsional)',
    example: '7b5c1a40-2d1a-4c32-9e77-1234567890ab',
  })
  @IsOptional()
  @IsUUID()
  tripId?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Timestamp pencatatan dari perangkat OBD-II / aplikasi mobile (ISO 8601)',
    example: '2026-12-04T03:30:00.000Z',
  })
  @IsOptional()
  @IsISO8601()
  recordedAt?: string;

  @ApiPropertyOptional({
    description: 'Putaran mesin (PID 0C)',
    minimum: 0,
    maximum: 15000,
    example: 2450,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(15000)
  engineRpm?: number;

  @ApiPropertyOptional({
    description: 'Kecepatan kendaraan dalam km/h (PID 0D)',
    minimum: 0,
    maximum: 350,
    example: 65,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(350)
  vehicleSpeedKmh?: number;

  @ApiPropertyOptional({
    description: 'Beban mesin terhitung dalam persen (PID 04)',
    minimum: 0,
    maximum: 100,
    example: 42.5,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(100)
  engineLoadPct?: number;

  @ApiPropertyOptional({
    description: 'Suhu cairan pendingin mesin dalam °C (PID 05)',
    minimum: -40,
    maximum: 215,
    example: 89.5,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-40)
  @Max(215)
  coolantTempC?: number;

  @ApiPropertyOptional({
    description: 'Voltase modul kontrol / aki dalam Volt (PID 42)',
    minimum: 0,
    maximum: 24,
    example: 14.1,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(24)
  controlModuleVoltageV?: number;

  @ApiPropertyOptional({
    description: 'Suhu udara masuk intake dalam °C (PID 0F)',
    minimum: -40,
    maximum: 215,
    example: 38.0,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-40)
  @Max(215)
  intakeAirTempC?: number;

  @ApiPropertyOptional({
    description: 'Laju aliran massa udara (MAF) dalam gram/detik (PID 10)',
    minimum: 0,
    maximum: 1000,
    example: 14.8,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(1000)
  massAirFlowGps?: number;

  @ApiPropertyOptional({
    description: 'Suhu udara luar dalam °C (PID 46)',
    minimum: -40,
    maximum: 100,
    example: 31.0,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-40)
  @Max(100)
  ambientAirTempC?: number;

  @ApiPropertyOptional({
    description: 'Posisi bukaan throttle dalam persen (PID 11)',
    minimum: 0,
    maximum: 100,
    example: 24.5,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(100)
  throttlePositionPct?: number;
}
