import { ConfigService } from '@nestjs/config';

export type RedisConnectionConfig = {
  host: string;
  port: number;
  password?: string;
  tls?: Record<string, never>;
};

/** Shared Redis client options for BullMQ and health checks. */
export function buildRedisConnectionOptions(
  config: ConfigService,
): RedisConnectionConfig {
  const options: RedisConnectionConfig = {
    host: config.getOrThrow<string>('REDIS_HOST'),
    port: config.getOrThrow<number>('REDIS_PORT'),
  };

  const password = config.get<string>('REDIS_PASSWORD');
  if (password) {
    options.password = password;
  }

  if (config.get<boolean>('REDIS_TLS')) {
    options.tls = {};
  }

  return options;
}
