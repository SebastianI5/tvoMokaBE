import { Controller, Get, Req, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorResult,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';
import Redis from 'ioredis';
import { Public } from '../common/decorators/public.decorator';
import { buildRedisConnectionOptions } from '../config/redis.connection';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
    private readonly config: ConfigService,
  ) {}

  private async redisCheck(): Promise<HealthIndicatorResult> {
    const key = 'redis';
    const client = new Redis({
      ...buildRedisConnectionOptions(this.config),
      maxRetriesPerRequest: 1,
      lazyConnect: true,
      connectTimeout: 2000,
    });
    try {
      await client.connect();
      const pong = await client.ping();
      await client.quit();
      if (pong !== 'PONG') {
        return { [key]: { status: 'down' } };
      }
      return { [key]: { status: 'up' } };
    } catch (error) {
      try {
        client.disconnect();
      } catch {
        /* ignore */
      }
      throw error;
    }
  }

  /** Public liveness — process is up (no dependency details). */
  @Public()
  @Get()
  live() {
    return { status: 'ok' };
  }

  private assertHealthReadyAuthorized(req: Request) {
    const expected = this.config.get<string>('HEALTH_READY_TOKEN');
    if (!expected) {
      return;
    }
    const header = req.headers['x-health-token'];
    const provided = Array.isArray(header) ? header[0] : header;
    if (!provided || !this.timingSafeEqualStrings(expected, provided)) {
      throw new UnauthorizedException();
    }
  }

  private timingSafeEqualStrings(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) {
      return false;
    }
    return timingSafeEqual(bufA, bufB);
  }

  /** Readiness — DB + Redis. Optional HEALTH_READY_TOKEN + x-health-token header. */
  @Public()
  @Get('ready')
  @HealthCheck()
  ready(@Req() req: Request) {
    this.assertHealthReadyAuthorized(req);
    return this.health.check([
      () => this.db.pingCheck('database'),
      () => this.redisCheck(),
    ]);
  }
}
