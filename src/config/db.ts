import Knex from 'knex';
import { env } from './env';

export const db = Knex({
  client: 'pg',
  connection: {
    connectionString: env.DATABASE_URL,
    ssl: env.isProd() ? { rejectUnauthorized: false } : false,
  },
  pool: { min: 2, max: 10 },
  // Log slow queries in development
  debug: false,
});

// Test connection on startup
export async function checkDbConnection(): Promise<void> {
  await db.raw('SELECT 1');
}
