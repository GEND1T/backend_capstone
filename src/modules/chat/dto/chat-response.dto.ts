import { ApiProperty } from '@nestjs/swagger';

export class ChatSourceDto {
  @ApiProperty({ example: 'Spesifikasi Mobil: Toyota Avanza 1.3 E MT (2023)' })
  judul_utama: string;

  @ApiProperty({ example: 'kb_spesifikasi_mobil.md' })
  source: string;
}

export class ChatResponseDto {
  @ApiProperty({
    example: 'Kapasitas tangki bahan bakar Toyota Avanza 1.3 E MT (2023) adalah 43 liter.',
  })
  reply: string;

  @ApiProperty({ type: [ChatSourceDto] })
  sources: ChatSourceDto[];
}
