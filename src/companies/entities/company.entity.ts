import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { CompanyStatus } from '../enums/company-status.enum';

/**
 * Tenant root. Every tenant-scoped row carries a `company_id` pointing here,
 * and the row-level security policies resolve isolation against it.
 *
 * This entity absorbs what `organization_settings` held as a singleton: the
 * relationship would be a mandatory 1:1, and the tenant guard has to load the
 * company on every request anyway to check `status`. Keeping the settings here
 * makes that a single read and removes one table from the set whose RLS policy
 * must never be forgotten.
 */
@Entity('companies')
export class Company {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column()
  name!: string;

  /**
   * Globally unique, URL-safe tenant identifier. Kept globally unique (rather
   * than per-tenant) because it is the handle used from outside any tenant
   * context — support tooling, platform administration and any future
   * subdomain routing.
   */
  @Column({ unique: true })
  slug!: string;

  @Column({
    type: 'enum',
    enum: CompanyStatus,
    default: CompanyStatus.ACTIVE,
  })
  status!: CompanyStatus;

  /**
   * Reserved for the platform-owned company that holds ROOT users. It is
   * excluded from every tenant-facing listing; a dedicated flag keeps that
   * filter honest even if the reserved slug is ever renamed.
   */
  @Column({ name: 'is_platform', default: false })
  isPlatform!: boolean;

  @Column({ type: 'jsonb', default: {} })
  branding!: Record<string, unknown>;

  @Column({ name: 'default_locale', default: 'en' })
  defaultLocale!: string;

  @Column({ name: 'feature_flags', type: 'jsonb', default: {} })
  featureFlags!: Record<string, unknown>;

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;

  @Column({ name: 'purge_at', type: 'timestamptz', nullable: true })
  purgeAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
