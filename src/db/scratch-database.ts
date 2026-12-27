// Tests only: points this process at a new, migrated, empty database, for code that needs
// a database with no club (the installer). Needs a login that may create databases.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { closeDb, databaseUrl } from "./client.ts";
import { migrate } from "./migrate.ts";

async function run(connectionString: string, statement: string): Promise<void> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

/** Creates the database and switches DATABASE_URL to it; the returned function drops it and switches back. */
export async function useScratchDatabase(): Promise<() => Promise<void>> {
  const before = process.env.DATABASE_URL;
  const base = databaseUrl();
  const name = `myarc_scratch_${randomUUID().replaceAll("-", "")}`;
  await run(base, `create database ${name}`);
  const url = new URL(base);
  url.pathname = `/${name}`;
  await closeDb();
  process.env.DATABASE_URL = url.toString();
  await migrate();
  return async () => {
    await closeDb();
    if (before === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = before;
    await run(base, `drop database ${name} with (force)`);
  };
}

/** Runs fn with DATABASE_URL set to a new login on the scratch database that is held to row-level security. */
export async function withLimitedLogin<T>(fn: () => Promise<T>): Promise<T> {
  const scratch = databaseUrl();
  const login = `myarc_limited_${randomUUID().replaceAll("-", "")}`;
  const password = randomUUID();
  await run(scratch, `create role ${login} login nosuperuser nobypassrls password '${password}'; grant select on all tables in schema public to ${login}`);
  const url = new URL(scratch);
  url.username = login;
  url.password = password;
  await closeDb();
  process.env.DATABASE_URL = url.toString();
  try {
    return await fn();
  } finally {
    await closeDb();
    process.env.DATABASE_URL = scratch;
    await run(scratch, `drop owned by ${login}; drop role ${login}`);
  }
}
