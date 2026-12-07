import 'temporal-polyfill/full/global';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { TransformInterceptor } from './common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from './common/exceptions-filter/http-exception.filter.js';
import { configureMerchantImportBody } from './modules/merchant-portal/merchant-import-body.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { applyTrustProxy } from './common/utils/trust-proxy.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureMerchantImportBody(app);
  const configService = app.get(ConfigService);
  // Off by default: request.ip stays the TCP peer unless TRUST_PROXY names the proxies.
  applyTrustProxy(app, configService.get<string>('TRUST_PROXY'));
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true }),
  );
  app.useGlobalInterceptors(new TransformInterceptor());
  app.useGlobalFilters(new HttpExceptionFilter());
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Fleetora API')
    .setDescription('Fleetora core backend API documentation')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);
  await app.listen(configService.get<number>('PORT') ?? 3001);
}
await bootstrap();
