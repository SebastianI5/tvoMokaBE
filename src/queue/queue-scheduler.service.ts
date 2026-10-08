import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PURGE_QUEUE } from './account-purge.processor';
import { AUTH_TOKEN_CLEANUP_QUEUE } from './auth-token-cleanup.processor';

@Injectable()
export class QueueSchedulerService implements OnModuleInit {
  constructor(
    @InjectQueue(PURGE_QUEUE) private readonly purgeQueue: Queue,
    @InjectQueue(AUTH_TOKEN_CLEANUP_QUEUE)
    private readonly authTokenCleanupQueue: Queue,
  ) {}

  async onModuleInit() {
    await this.purgeQueue.upsertJobScheduler(
      'hourly-purge',
      { pattern: '0 * * * *' },
      {
        name: 'hourly-purge',
        data: {},
        opts: {
          removeOnComplete: true,
          removeOnFail: 50,
        },
      },
    );

    await this.authTokenCleanupQueue.upsertJobScheduler(
      'daily-auth-token-cleanup',
      { pattern: '0 4 * * *' },
      {
        name: 'daily-auth-token-cleanup',
        data: {},
        opts: {
          removeOnComplete: true,
          removeOnFail: 50,
        },
      },
    );
  }
}
