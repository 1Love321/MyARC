// pnpm db:migrate: applies the Drizzle migrations in drizzle/, then makes sure every
// table is held to its row-level-security policies. Safe to run any number of times.
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate as applyMigrations } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { databaseUrl } from "./client.ts";
import { APP_ROLE } from "./rls.ts";

const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url));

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

export async function migrate(): Promise<void> {
  const pool = new pg.Pool({ connectionString: databaseUrl(), max: 1 });
  const client = await pool.connect();
  try {
    await client.query("select pg_advisory_lock(hashtext('myarc:migrate'))");
    await applyMigrations(drizzle(client), { migrationsFolder: MIGRATIONS });
    await client.query(SECURE_TABLES);
  } finally {
    await client.query("select pg_advisory_unlock(hashtext('myarc:migrate'))").catch(() => undefined);
    client.release();
    await pool.end();
  }
}

if (import.meta.main) {
  await migrate();
  console.log("Database migrations applied.");
}
