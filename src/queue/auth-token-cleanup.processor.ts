import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { AuthToken } from '../auth/entities/auth-token.entity';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { SystemContextService } from '../tenancy/system-context';

export const AUTH_TOKEN_CLEANUP_QUEUE = 'auth-token-cleanup';

@Processor(AUTH_TOKEN_CLEANUP_QUEUE)
export class AuthTokenCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(AuthTokenCleanupProcessor.name);

  constructor(
    private readonly config: ConfigService,
    private readonly systemContext: SystemContextService,
  ) {
    super();
  }

  /**
   * Expiry-based deletion that deliberately spans every tenant: retention is
   * a platform concern, and a per-company sweep would be the same query run
   * N times. There is no request and so no tenant to scope to.
   */
  async process(_job: Job): Promise<void> {
    const retentionDays =
      this.config.get<number>('TOKEN_CLEANUP_RETENTION_DAYS') ?? 7;
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

    await this.systemContext.runAsSystem(
      'queue.token_cleanup',
      async (manager) => {
        const authResult = await manager
          .getRepository(AuthToken)
          .createQueryBuilder()
          .delete()
          .where('expires_at < :cutoff', { cutoff })
          .execute();

        const refreshResult = await manager
          .getRepository(RefreshToken)
          .createQueryBuilder()
          .delete()
          .where(
            '(expires_at < :cutoff OR (revoked_at IS NOT NULL AND revoked_at < :cutoff))',
            { cutoff },
          )
          .execute();

        this.logger.log(
          `Auth token cleanup: removed ${authResult.affected ?? 0} auth_tokens, ${refreshResult.affected ?? 0} refresh_tokens (cutoff ${cutoff.toISOString()})`,
        );
      },
    );
  }
}
