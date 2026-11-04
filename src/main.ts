import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  // 1. Instansiasi Application Context menggunakan AppModule sebagai root
  const app = await NestFactory.create(AppModule);

  // 2. Menentukan port listener (mengambil dari env atau default 3000)
  const port = process.env.PORT ?? 3000;

  // 3. Menjalankan HTTP server
  await app.listen(port);

  console.log(`🚀 Aplikasi NestJS berhasil berjalan di http://localhost:${port}`);
}

// Memanggil fungsi asynchronous bootstrap
bootstrap();