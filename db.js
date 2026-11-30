import pg from 'pg';
import {attachDatabasePool} from '@vercel/functions';

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required. Copy .env.example to .env and configure PostgreSQL.');
}

const databaseUrl=new URL(process.env.DATABASE_URL);
if(databaseUrl.searchParams.has('sslmode'))databaseUrl.searchParams.set('sslmode','verify-full');
export const pool = new Pool({
  connectionString: databaseUrl.href,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : false,
  max: process.env.VERCEL?3:10,
  connectionTimeoutMillis: 15000,
  idleTimeoutMillis: 30_000,
  allowExitOnIdle: true
});
if(process.env.VERCEL)attachDatabasePool(pool);

export const query = (text, values) => pool.query(text, values);

export async function transaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
