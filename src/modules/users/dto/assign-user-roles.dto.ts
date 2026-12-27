import { ApiProperty } from '@nestjs/swagger';
import { ArrayNotEmpty, IsArray, IsUUID } from 'class-validator';

export class AssignUserRolesDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: 'Daftar UUID role aktif yang akan ditautkan ke user',
    example: ['00000000-0000-4000-8000-000000000001'],
  })
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true })
  roleIds: string[];
}
