// The database connection. Only code in src/db may import this file (enforced by ESLint);
// everything else goes through withClub so every query runs under row-level security.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index.ts";

const DEVELOPMENT_URL = "postgres://myarc:myarc-dev-only@localhost:5432/myarc";

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (url) return url;
  if (process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is not set");
  }
  return DEVELOPMENT_URL;
}

export type Db = NodePgDatabase<typeof schema>;

let pool: pg.Pool | undefined;
let db: Db | undefined;

export function getPool(): pg.Pool {
  pool ??= new pg.Pool({ connectionString: databaseUrl() });
  return pool;
}

export function getDb(): Db {
  db ??= drizzle(getPool(), { schema });
  return db;
}

export async function closeDb(): Promise<void> {
  const open = pool;
  pool = undefined;
  db = undefined;
  await open?.end();
}
