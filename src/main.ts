import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { AppModule } from './app.module';

/**
 * Node terminates the process on an unhandled rejection. A background write
 * that fails — an audit entry, a queued job's callback — would therefore take
 * the whole API down rather than logging a problem, which is the wrong trade
 * for a server: losing one side effect beats losing every in-flight request.
 *
 * This is a safety net, not a licence to leave rejections unhandled; each one
 * logged here is a bug to fix at its source.
 */
function installProcessGuards(logger: Logger): void {
  process.on('unhandledRejection', (reason: unknown) => {
    logger.error(
      reason instanceof Error
        ? (reason.stack ?? reason.message)
        : String(reason),
      'Unhandled promise rejection',
    );
  });

  process.on('uncaughtException', (err: Error) => {
    logger.error(err.stack ?? err.message, 'Uncaught exception');
  });
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  installProcessGuards(app.get(Logger));
  app.use(helmet());
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const config = app.get(ConfigService);
  const isProd = config.get<string>('NODE_ENV') === 'production';
  const enableSwagger =
    !isProd || config.get<string>('ENABLE_SWAGGER') === 'true';

  const trustProxy = config.get<boolean | number | undefined>('TRUST_PROXY');
  if (trustProxy !== undefined) {
    app.set('trust proxy', trustProxy);
  } else if (isProd) {
    app.set('trust proxy', 1);
  }

  app.enableCors({
    origin: config.getOrThrow<string>('CORS_ORIGIN'),
    credentials: true,
  });

  if (enableSwagger) {
    const swagger = new DocumentBuilder()
      .setTitle('tvoMoka API')
      .setDescription('Enterprise CRM boilerplate API')
      .setVersion('1.0')
      .addCookieAuth('access_token')
      .build();
    const document = SwaggerModule.createDocument(app, swagger);
    SwaggerModule.setup('docs', app, document);

    try {
      const outDir = join(process.cwd(), 'openapi');
      mkdirSync(outDir, { recursive: true });
      writeFileSync(
        join(outDir, 'openapi.json'),
        JSON.stringify(document, null, 2),
      );
    } catch (err) {
      if (!isProd) throw err;
      // Narrowed to a string rather than logged as the raw `unknown` a catch
      // binding carries: the pino signature would otherwise receive an `any`.
      app
        .get(Logger)
        .warn(
          `Skipping openapi.json write (non-fatal in production): ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
    }
  }

  const port = config.get<number>('PORT') ?? 3000;
  await app.listen(port);
}
void bootstrap();
