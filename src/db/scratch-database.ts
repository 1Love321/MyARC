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

/**
 * Creates a new, migrated database without switching this process to it, and returns its URL
 * and a function that drops it. Tests that run pg_dump use one: test files run in parallel and
 * create and drop schemas in the shared database, which collides with a dump of it (#108).
 */
export async function createScratchDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const base = databaseUrl();
  const name = `myarc_scratch_${randomUUID().replaceAll("-", "")}`;
  await run(base, `create database ${name}`);
  const url = new URL(base);
  url.pathname = `/${name}`;
  const drop = () => dropWhenClosed(base, name);
  try {
    await migrate({ connectionString: url.toString() });
  } catch (error) {
    // A migration that fails (say, one being written) would otherwise leave a database per run.
    await drop();
    throw error;
  }
  return { url: url.toString(), drop };
}

// A pool's clients can still be closing just after pool.end(). Forcing the drop at that moment
// terminates them, and the client's error event fails the test run (57P01). So wait up to two
// seconds for them to close, and force only after that.
async function dropWhenClosed(base: string, name: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      return await run(base, `drop database ${name}`);
    } catch (error) {
      if ((error as { code?: string }).code !== "55006") throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  await run(base, `drop database ${name} with (force)`);
}

/** Creates the database and switches DATABASE_URL to it; the returned function drops it and switches back. */
export async function useScratchDatabase(): Promise<() => Promise<void>> {
  const before = process.env.DATABASE_URL;
  const scratch = await createScratchDatabase();
  await closeDb();
  process.env.DATABASE_URL = scratch.url;
  return async () => {
    await closeDb();
    if (before === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = before;
    await scratch.drop();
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
