import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { ClientIpThrottlerGuard } from './common/client-ip-throttler.guard.js';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthModule } from './auth/auth.module.js';
import { MailModule } from './mail/mail.module.js';
import { AdminModule } from './admin/admin.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { BookingsModule } from './bookings/bookings.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { TechniciansModule } from './technicians/technicians.module.js';
import { validateEnv } from './config/env.validation.js';

// NestJS Observe (tracing/metrics) is optional: it only switches on when its
// keys are configured, instead of shipping placeholder keys.
export const observeEnabled = Boolean(process.env.OBSERVE_APP_KEY && process.env.OBSERVE_APP_SECRET);
export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Reads the environment and refuses to start if settings are missing/unsafe.
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),

    // Rate limiting per visitor IP. This default is generous; sensitive routes
    // (login, register, password reset) set much stricter limits themselves.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 120 }]),

    // Background jobs (e.g. expiring booking requests nobody accepted).
    ScheduleModule.forRoot(),

    ...(observeEnabled
      ? [
          ObserveModule.forRoot({
            appKey: process.env.OBSERVE_APP_KEY!,
            appSecret: process.env.OBSERVE_APP_SECRET!,
            serviceId: 'backend',
          }),
        ]
      : []),
    PrismaModule,
    MailModule,
    AuthModule,
    AdminModule,
    CatalogModule,
    BookingsModule,
    CustomersModule,
    TechniciansModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: ClientIpThrottlerGuard }],
})
export class AppModule {}
