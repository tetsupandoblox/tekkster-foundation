// Opens an encrypted connection to a Supabase database from a variable in the app's (or this repo's)
// git-ignored .env.local. Never prints the address.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Supabase signs every project's database certificate with its own root CA (valid to 2031-04-26). Public.
export const SUPABASE_CA_FILE = fileURLToPath(new URL('../../db/supabase-ca.crt', import.meta.url));
// The foundation's own migrations, wherever the package is installed.
export const FOUNDATION_DIR = fileURLToPath(new URL('../../db/migrations', import.meta.url));

export function envValue(name: string): string {
  if (!process.env[name] && existsSync('.env.local')) process.loadEnvFile('.env.local');
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is empty in .env.local`);
  return v;
}

export async function connectTo(url: string): Promise<pg.Client> {
  const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: true, ca: readFileSync(SUPABASE_CA_FILE, 'utf8') }, connectionTimeoutMillis: 10_000 });
  await db.connect();
  return db;
}

export async function connectFromEnv(name: string): Promise<pg.Client> {
  return connectTo(envValue(name));
}
