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
  if (!pool) {
    pool = new pg.Pool({ connectionString: databaseUrl() });
    // The server can end an idle connection (a restart, or a test dropping its scratch database).
    // pg then emits the error on the pool, which drops that connection; without a listener it would crash the process.
    pool.on("error", (error) => console.error("Database connection error:", error.message));
  }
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
