import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { AUDIT_ACTIONS } from '../audit/audit-actions.catalog';
import { SystemContextService } from '../tenancy/system-context';
import { TenantContextService } from '../tenancy/tenant-context';

export const PURGE_QUEUE = 'account-purge';

@Processor(PURGE_QUEUE)
export class AccountPurgeProcessor extends WorkerHost {
  private readonly logger = new Logger(AccountPurgeProcessor.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly audit: AuditService,
    private readonly systemContext: SystemContextService,
    private readonly tenantContext: TenantContextService,
  ) {
    super();
  }

  /**
   * Runs with no request, and therefore no tenant, so the sweep across every
   * company happens under a system context. Each user is then purged inside
   * their own tenant: `scrubUserPii` and the audit entry must be attributed
   * to the company the user belonged to, not to no company at all.
   */
  async process(_job: Job): Promise<void> {
    const due = await this.systemContext.runAsSystem(
      'queue.account_purge',
      () => this.usersService.findDueForPurge(),
    );

    for (const user of due) {
      this.logger.log(`Purging user ${user.id}`);
      await this.systemContext.runAsSystem(
        'queue.account_purge',
        async (manager) => {
          this.tenantContext.set({
            companyId: user.companyId,
            userId: null,
            bypass: true,
            manager,
          });
          // Scrub PII from prior audit rows before hard-delete
          await this.audit.scrubUserPii(user.id);
          await this.audit.log({
            actorUserId: null,
            action: AUDIT_ACTIONS.USERS_PURGED,
            resourceType: 'user',
            resourceId: user.id,
            metadata: { purged: true },
          });
          await this.usersService.anonymizeAndDelete(user.id);
        },
      );
    }
  }
}
