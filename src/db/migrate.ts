// pnpm db:migrate: applies the Drizzle migrations in drizzle/, then makes sure every
// table is held to its row-level-security policies. Safe to run any number of times, and
// by several processes at once: an advisory lock lets one run at a time. The web container
// runs it before it serves (docker/entrypoint.sh --migrate); the worker waits for it.
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate as applyMigrations } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { databaseUrl } from "./client.ts";
import { APP_ROLE } from "./rls.ts";

const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url));
export const MIGRATION_LOCK = "myarc:migrate";

/** Where the migrations and their bookkeeping table are; tests point these elsewhere. */
export interface MigrateOptions {
  /** Another database than DATABASE_URL's, such as the one a restore fills. */
  connectionString?: string;
  migrationsFolder?: string;
  migrationsSchema?: string;
  migrationsTable?: string;
}

function resolve(options: MigrateOptions) {
  return {
    migrationsFolder: options.migrationsFolder ?? MIGRATIONS,
    migrationsSchema: options.migrationsSchema ?? "drizzle",
    migrationsTable: options.migrationsTable ?? "__drizzle_migrations",
  };
}

// Creates APP_ROLE when the migrating role would bypass row-level security, grants it the
// app's tables (now and later), and forces row-level security so table owners obey it too.
const SECURE_TABLES = `
do $$
declare
  me record;
  t record;
begin
  select rolsuper, rolbypassrls into me from pg_roles where rolname = current_user;
  if (me.rolsuper or me.rolbypassrls) and not exists (select 1 from pg_roles where rolname = '${APP_ROLE}') then
    create role ${APP_ROLE} nologin nosuperuser nobypassrls noinherit;
  end if;
  if exists (select 1 from pg_roles where rolname = '${APP_ROLE}') then
    if me.rolbypassrls and not me.rolsuper and not pg_has_role(current_user, '${APP_ROLE}', 'SET') then
      execute format('grant ${APP_ROLE} to %I', current_user);
    end if;
    grant usage on schema public to ${APP_ROLE};
    grant select, insert, update, delete on all tables in schema public to ${APP_ROLE};
    grant usage, select on all sequences in schema public to ${APP_ROLE};
    alter default privileges in schema public grant select, insert, update, delete on tables to ${APP_ROLE};
    alter default privileges in schema public grant usage, select on sequences to ${APP_ROLE};
  end if;
  for t in
    select c.oid::regclass as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity and not c.relforcerowsecurity
  loop
    execute format('alter table %s force row level security', t.name);
  end loop;
end $$;`;

async function withConnection<T>(work: (client: pg.PoolClient) => Promise<T>, connectionString = databaseUrl()): Promise<T> {
  const pool = new pg.Pool({ connectionString, max: 1 });
  try {
    const client = await pool.connect();
    try {
      return await work(client);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

/** Securing the tables failed after the migrations were applied and recorded. */
export class SecureTablesError extends Error {}

/** Applies the pending migrations in one transaction: if one fails, none of them stays. */
export async function migrate(options: MigrateOptions = {}): Promise<void> {
  await withConnection(async (client) => {
    await client.query("select pg_advisory_lock(hashtext($1))", [MIGRATION_LOCK]);
    try {
      await applyMigrations(drizzle(client), resolve(options));
      await client.query(SECURE_TABLES).catch((cause: unknown) => {
        throw new SecureTablesError(cause instanceof Error ? cause.message : String(cause), { cause });
      });
    } finally {
      await client.query("select pg_advisory_unlock(hashtext($1))", [MIGRATION_LOCK]).catch(() => undefined);
    }
  }, options.connectionString);
}

/** How many migrations are not applied yet, decided the way Drizzle's migrator decides. */
export async function pendingMigrations(options: MigrateOptions = {}): Promise<number> {
  const { migrationsFolder, migrationsSchema, migrationsTable } = resolve(options);
  const files = readMigrationFiles({ migrationsFolder });
  const last = await withConnection(async (client) => {
    const db = drizzle(client);
    const table = `${migrationsSchema}.${migrationsTable}`;
    const found = await db.execute<{ found: boolean }>(sql`select to_regclass(${table}) is not null as found`);
    if (!found.rows[0]?.found) return null;
    const rows = await db.execute<{ created_at: string | null }>(
      sql`select created_at from ${sql.identifier(migrationsSchema)}.${sql.identifier(migrationsTable)} order by created_at desc limit 1`,
    );
    return rows.rows[0]?.created_at ?? null;
  });
  return files.filter((file) => last === null || Number(last) < file.folderMillis).length;
}

/** Resolves once no migration is pending; the worker calls this before it starts. */
export async function waitForMigrations(
  options: MigrateOptions & { intervalMs?: number; timeoutMs?: number; onWait?: () => void } = {},
): Promise<void> {
  const { intervalMs = 2_000, timeoutMs = 5 * 60_000, onWait } = options;
  const deadline = Date.now() + timeoutMs;
  let pending = await pendingMigrations(options);
  if (pending > 0) onWait?.();
  while (pending > 0) {
    if (Date.now() >= deadline) {
      throw new Error(`${pending} database migration(s) still pending after ${timeoutMs / 1000} seconds`);
    }
    await new Promise((done) => setTimeout(done, intervalMs));
    pending = await pendingMigrations(options);
  }
}

if (import.meta.main) {
  try {
    await migrate();
    console.log("Database migrations applied.");
  } catch (error) {
    const outcome =
      error instanceof SecureTablesError
        ? "The migrations were applied, but granting the app role and forcing row-level security failed; the next start tries that again."
        : "The failed run was rolled back and left the database as it was.";
    console.error(
      `Database migrations failed, so MyARC is not starting. ${outcome}\n` +
        `Cause: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
