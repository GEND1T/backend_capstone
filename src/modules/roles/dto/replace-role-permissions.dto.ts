import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsUUID } from 'class-validator';

export class ReplaceRolePermissionsDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: 'Daftar lengkap UUID permission yang menggantikan mapping role saat ini (array kosong diperbolehkan kecuali melanggar proteksi admin)',
    example: [],
  })
  @IsArray()
  @IsUUID('4', { each: true })
  permissionIds: string[];
}
