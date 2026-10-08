import { Injectable } from '@nestjs/common';
import { AuditLog } from './entities/audit-log.entity';
import { TenantContextService } from '../tenancy/tenant-context';
import { AuditAction } from './audit-actions.catalog';
import { PaginatedResult, paginate } from '../common/pagination';
import { ListAuditQueryDto } from './dto/list-audit-query.dto';

/** Sortable columns exposed to `?sort=` on GET /audit. */
const AUDIT_SORT_MAP = {
  createdAt: 'audit.createdAt',
  action: 'audit.action',
} as const;

@Injectable()
export class AuditService {
  constructor(private readonly tenantContext: TenantContextService) {}

  /**
   * Resolved per call from the request's transaction.
   *
   * An injected repository takes its own pooled connection, which is not the
   * one carrying this request's tenant — writes would land outside the
   * request's transaction and survive a rollback, and reads would not be
   * scoped. This is the reason every tenant-aware service resolves its
   * repository this way.
   */
  private repo() {
    return this.tenantContext.manager().getRepository(AuditLog);
  }

  log(input: {
    actorUserId?: string | null;
    action: AuditAction;
    resourceType?: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
    ipAddress?: string;
  }) {
    const repo = this.repo();
    return repo.save(
      repo.create({
        // Null for platform-level events, which belong to no tenant.
        companyId: this.tenantContext.getOrNull()?.companyId ?? null,
        actorUserId: input.actorUserId ?? null,
        action: input.action,
        resourceType: input.resourceType ?? null,
        resourceId: input.resourceId ?? null,
        metadata: input.metadata ?? {},
        ipAddress: input.ipAddress ?? null,
      }),
    );
  }

  async list(query: ListAuditQueryDto): Promise<PaginatedResult<AuditLog>> {
    const qb = this.repo()
      .createQueryBuilder('audit')
      .where('audit.company_id = :companyId', {
        companyId: this.tenantContext.requireCompanyId(),
      });

    if (query.action) {
      qb.andWhere('audit.action = :action', { action: query.action });
    }

    if (query.actorUserId) {
      qb.andWhere('audit.actorUserId = :actorUserId', {
        actorUserId: query.actorUserId,
      });
    }

    if (query.resourceType) {
      qb.andWhere('audit.resourceType = :resourceType', {
        resourceType: query.resourceType,
      });
    }

    if (query.from) {
      qb.andWhere('audit.createdAt >= :from', { from: query.from });
    }

    if (query.to) {
      qb.andWhere('audit.createdAt <= :to', { to: query.to });
    }

    if (query.search) {
      // Audit rows hold no free text beyond identifiers, so search targets the
      // fields an operator actually types: action key and resource id.
      qb.andWhere(
        '(audit.action ILIKE :search OR audit.resourceId ILIKE :search)',
        { search: `%${query.search}%` },
      );
    }

    return paginate(qb, query, {
      sortMap: AUDIT_SORT_MAP,
      defaultSort: 'createdAt',
    });
  }

  /** Remove PII from audit metadata for a user about to be purged (GDPR). */
  async scrubUserPii(userId: string) {
    await this.repo()
      .createQueryBuilder()
      .update()
      .set({
        actorUserId: null,
        ipAddress: null,
        metadata: { redacted: true },
      })
      .where('actor_user_id = :userId OR resource_id = :userId', { userId })
      .execute();
  }
}
