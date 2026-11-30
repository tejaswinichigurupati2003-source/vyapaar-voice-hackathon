import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../db.js';

const directory = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const files = (await fs.readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
for (const file of files) {
  const existing = await pool.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
  if (existing.rowCount) { console.log(`Skipped ${file}`); continue; }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(await fs.readFile(path.join(directory, file), 'utf8'));
    await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    await client.query('COMMIT');
    console.log(`Applied ${file}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
await pool.end();
