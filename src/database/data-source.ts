import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { config as dotenv } from 'dotenv';
import { ENTITIES } from './entities';

dotenv();

const isCompiled = __filename.endsWith('.js');

export default new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 5432),
  // Migrations and seeds run as the schema owner, which owns the tables and
  // may create new ones. The runtime connects as the application role
  // instead, which has no BYPASSRLS so the policies actually apply to it.
  username: process.env.DB_MIGRATION_USERNAME ?? process.env.DB_USERNAME,
  password: process.env.DB_MIGRATION_PASSWORD ?? process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  entities: ENTITIES,
  // Explicit: schema changes go through migrations only, never through sync.
  synchronize: false,
  migrations: [isCompiled ? 'dist/migrations/*.js' : 'src/migrations/*.ts'],
});
