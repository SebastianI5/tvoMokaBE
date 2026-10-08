import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('menu_items')
export class MenuItem {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /**
   * Null marks a platform default shared by every tenant; a value marks an
   * entry belonging to one company, which may override a default with the
   * same `code`.
   */
  @Column({ name: 'company_id', type: 'uuid', nullable: true })
  companyId!: string | null;

  @Column()
  code!: string;

  @Column({ name: 'parent_id', type: 'uuid', nullable: true })
  parentId!: string | null;

  @ManyToOne(() => MenuItem, (item) => item.children, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'parent_id' })
  parent!: MenuItem | null;

  @OneToMany(() => MenuItem, (item) => item.parent)
  children!: MenuItem[];

  @Column({ type: 'varchar', nullable: true })
  route!: string | null;

  @Column({ type: 'varchar', nullable: true })
  icon!: string | null;

  @Column({ name: 'label_key' })
  labelKey!: string;

  @Column({ name: 'required_permission', type: 'varchar', nullable: true })
  requiredPermission!: string | null;

  @Column({ name: 'sort_order', default: 0 })
  sortOrder!: number;

  @Column({ name: 'is_active', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
