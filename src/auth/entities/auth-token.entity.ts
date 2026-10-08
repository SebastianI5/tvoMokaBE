import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { AuthTokenType } from '../enums/auth-token-type.enum';

@Entity('auth_tokens')
export class AuthToken {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @ManyToOne(() => User, (user) => user.authTokens, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: User;

  /**
   * Denormalised from the owning user.
   *
   * These rows are looked up by `token_hash` before the tenant is known, so
   * the RLS policy cannot join `users` to discover it — and even if it could,
   * that join would itself be filtered by the users policy. Carrying the value
   * on the row keeps the lookup a single indexed read and the policy simple.
   */
  @Column({ name: 'company_id', type: 'uuid' })
  companyId!: string;

  @Column({ type: 'enum', enum: AuthTokenType })
  type!: AuthTokenType;

  @Column({ name: 'token_hash' })
  tokenHash!: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ name: 'used_at', type: 'timestamptz', nullable: true })
  usedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
