import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import * as cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { runInCluster } from './cluster';

async function bootstrap() {
  const logger = new Logger('MelayurvedaBootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Trust single reverse-proxy hop (Nginx) so req.ip and ThrottlerGuard resolve real client IPs
  app.set('trust proxy', 1);

  // Security headers & cookies
  const isProduction = process.env.NODE_ENV === 'production';
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      hidePoweredBy: true,
      xssFilter: true,
      noSniff: true,
      hsts: isProduction ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          connectSrc: ["'self'", ...(isProduction ? [] : ['http://localhost:*', 'http://127.0.0.1:*']), 'https:'],
          fontSrc: ["'self'", 'https:', 'data:'],
          objectSrc: ["'none'"],
          mediaSrc: ["'self'"],
          frameSrc: ["'none'"],
        },
      },
    }),
  );
  app.use(cookieParser());

  // Strict CORS configuration: exact-origin matching only (never substring or wildcard reflection with credentials)
  const configuredOrigins = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o && o !== '*');

  const allowedOrigins = new Set<string>([
    'https://melayurveda.cloud',
    'https://www.melayurveda.cloud',
    ...configuredOrigins,
    ...(!isProduction
      ? ['http://localhost:3010', 'http://127.0.0.1:3010', 'http://localhost:3000', 'http://127.0.0.1:3000']
      : []),
  ]);

  app.enableCors({
    origin: (origin, callback) => {
      // Allow server-to-server requests with no browser Origin header
      if (!origin) {
        return callback(null, true);
      }

      let isWhitelisted = allowedOrigins.has(origin);
      if (!isWhitelisted && !isProduction) {
        try {
          const parsed = new URL(origin);
          isWhitelisted =
            parsed.protocol === 'http:' &&
            (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
        } catch {
          isWhitelisted = false;
        }
      }

      if (isWhitelisted) {
        callback(null, true);
      } else {
        logger.warn(`🛑 CORS Blocked Request from unauthorized origin: ${origin}`);
        callback(new Error(`Blocked by CORS policy: Origin '${origin}' is not allowed`), false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
  });

  // Global API prefix
  const globalPrefix = process.env.API_PREFIX || '/api/v1';
  app.setGlobalPrefix(globalPrefix.replace(/^\//, ''));

  // Global DTO validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Swagger OpenAPI Documentation — strictly non-production unless ENABLE_SWAGGER=true
  const enableSwagger = !isProduction || process.env.ENABLE_SWAGGER === 'true';
  if (enableSwagger) {
    const config = new DocumentBuilder()
      .setTitle('MELAYURVEDA Enterprise CRM API')
      .setDescription('Complete Ayurvedic Lead Management, Review & Operations REST API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
  }

  // Enable graceful shutdown hooks for zero-downtime load balancer connection draining
  app.enableShutdownHooks();

  const port = process.env.PORT || 4000;
  const server = await app.listen(port, '0.0.0.0');

  // Tune HTTP Keep-Alive for AWS ALB / Cloudflare / Nginx load balancers:
  // Must exceed the load balancer idle timeout (typically 60s) to prevent 502 Bad Gateway race conditions
  if (server && typeof (server as any).keepAliveTimeout !== 'undefined') {
    (server as any).keepAliveTimeout = 65000; // 65s (exceeds AWS ALB 60s idle timeout)
    (server as any).headersTimeout = 66000;   // 66s (must be > keepAliveTimeout)
  }

  logger.log(`Melayurveda API Server successfully listening on http://0.0.0.0:${port}${globalPrefix}`);
  logger.log(`Melayurveda CRM Core Backend running at: http://localhost:${port}/${globalPrefix.replace(/^\//, '')}`);
  logger.log(`Swagger OpenAPI Documentation available at: http://localhost:${port}/api/docs`);
  logger.log(`🛡️ Melayurveda Enterprise WAF (Web Application Firewall) Active: Bot Shield, Anti-Scraping, SQLi/XSS Filters, Brute-Force IP Ban`);
}

runInCluster(bootstrap);
