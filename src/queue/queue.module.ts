import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccountPurgeProcessor, PURGE_QUEUE } from './account-purge.processor';
import {
  AuthTokenCleanupProcessor,
  AUTH_TOKEN_CLEANUP_QUEUE,
} from './auth-token-cleanup.processor';
import { QueueSchedulerService } from './queue-scheduler.service';
import { UsersModule } from '../users/users.module';
import { AuditModule } from '../audit/audit.module';
import { buildRedisConnectionOptions } from '../config/redis.connection';
import { AuthToken } from '../auth/entities/auth-token.entity';
import { RefreshToken } from '../auth/entities/refresh-token.entity';

@Module({
  imports: [
    UsersModule,
    AuditModule,
    TypeOrmModule.forFeature([AuthToken, RefreshToken]),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: buildRedisConnectionOptions(config),
      }),
    }),
    BullModule.registerQueue({ name: PURGE_QUEUE }),
    BullModule.registerQueue({ name: AUTH_TOKEN_CLEANUP_QUEUE }),
  ],
  providers: [
    AccountPurgeProcessor,
    AuthTokenCleanupProcessor,
    QueueSchedulerService,
  ],
})
export class QueueModule {}
