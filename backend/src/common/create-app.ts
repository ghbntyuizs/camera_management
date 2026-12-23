import { ConsoleLogger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from '../app.module';
import { AuthGuard } from '../auth/auth.guard';
import { authorize } from '../auth/roles.guard';
import type { SessionRequest } from '../auth/sessions.service';
import { ApiErrorFilter, validationException } from './api-error.filter';

const startupLogContexts = new Set(['NestFactory', 'InstanceLoader', 'RoutesResolver', 'RouterExplorer', 'NestApplication']);

class CameraLogger extends ConsoleLogger {
  override log(message: unknown, ...params: unknown[]): void {
    if (!startupLogContexts.has(String(params.at(-1)))) super.log(message, ...params);
  }

  override error(message: unknown, ...params: unknown[]): void {
    // Lỗi khởi động được thông báo riêng để tránh in dữ liệu từ lỗi gốc.
    const context = params.at(-1);
    if (context !== 'ExceptionHandler' && context !== 'NestApplication') super.error(message, ...params);
  }
}

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    abortOnError: false,
    logger: new CameraLogger({ logLevels: ['log', 'warn', 'error'] }),
  });
  app.set('trust proxy', 1);
  app.useGlobalFilters(new ApiErrorFilter());
  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    validationError: { target: false, value: false },
    exceptionFactory: errors => validationException(errors),
  }));
  if (process.env.SWAGGER_ENABLED === 'true') {
    const auth = app.get(AuthGuard);
    app.use((request: SessionRequest & { path: string }, _response: unknown, next: (error?: unknown) => void) => {
      if (!/^\/api\/docs(?:\/|-(?:json|yaml)(?:\/|$)|$)/iu.test(request.path)) return next();
      void auth.authenticate(request).then(user => authorize(user, 'admin')).then(() => next(), next);
    });
    const swaggerConfig = new DocumentBuilder().setTitle('Giao diện lập trình của hệ thống giám sát camera').setVersion('0.1').build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swaggerConfig), {
      swaggerOptions: { persistAuthorization: false },
    });
  }
  return app;
}
