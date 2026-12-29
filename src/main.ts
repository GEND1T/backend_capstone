import { NestFactory, Reflector } from '@nestjs/core';
import { ClassSerializerInterceptor, ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module.js';

// Fix serialisasi tipe data BigInt dari Prisma (untuk ID tabel TelemetryLog)
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule);

  // 1. Prefix Global & CORS (untuk akses dari Frontend Dashboard & Mobile)
  app.setGlobalPrefix('api/v1');
  const rawCorsOrigins = (process.env.CORS_ORIGINS ?? '*').trim();
  const corsOrigins = rawCorsOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  const allowAllOrigins = corsOrigins.length === 0 || corsOrigins.includes('*');

  app.enableCors({
    origin: allowAllOrigins
      ? '*'
      : (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
          // Izinkan request non-browser (tanpa header Origin), mis. mobile app / curl / healthcheck
          if (!origin || corsOrigins.includes(origin)) {
            callback(null, true);
            return;
          }
          callback(null, false);
        },
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: !allowAllOrigins,
  });

  // 2. Global Validation Pipe & ClassSerializerInterceptor
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));

  // 3. Setup Dokumentasi Swagger API
  const config = new DocumentBuilder()
    .setTitle('OBD-II Engine Predictive Maintenance API')
    .setDescription('Dokumentasi Backend Monitoring Perawatan Mesin Mobil & Dashboard Admin')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  const port = process.env.PORT || 3000;
  await app.listen(port, '0.0.0.0');
  logger.log(`🚀 Server running on: http://0.0.0.0:${port}/api/v1`);
  logger.log(`📚 Swagger API Docs: http://localhost:${port}/api/docs`);
}
void bootstrap();