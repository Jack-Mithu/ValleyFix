// Must be the first import: loads backend/.env before other modules read it.
import './config/load-env.js';

import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule, ObserveInstrument, observeEnabled } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    ...(observeEnabled && { instrument: ObserveInstrument }),
  });

  // Hosting platforms (Render) put a proxy in front of the app. Trusting ONE
  // proxy hop makes req.ip the visitor's real IP, so rate limits apply per
  // visitor rather than to everyone at once.
  app.set('trust proxy', 1);

  // Security headers (no MIME sniffing, no framing, HSTS on HTTPS, etc.).
  // This is a JSON API, so the browser-page oriented CSP isn't needed.
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));

  // Allow browser requests from the Next.js frontend.
  // Set CORS_ORIGINS in production, e.g. "https://valleyfix.vercel.app".
  // (Mobile apps are not browsers, so CORS does not apply to them.)
  const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:3001')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({ origin: corsOrigins });

  // Validate incoming request data
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Finish in-flight requests and close DB connections cleanly when the
  // platform restarts or redeploys the app.
  app.enableShutdownHooks();

  await app.listen(process.env.PORT ?? 3000);
}

await bootstrap();
