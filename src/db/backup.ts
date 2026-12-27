// Database connection for backups and restores (P0-14). Only src/worker may import this file
// (enforced by ESLint): it works on the whole database, across every club.
import pg from "pg";
import { databaseUrl } from "./client.ts";

export { databaseUrl as backupDatabaseUrl };

async function withClient<T>(connectionString: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** How many clubs the database holds; 0 when it has no club table yet. */
export function countClubs(connectionString = databaseUrl()): Promise<number> {
  return withClient(connectionString, async (client) => {
    const found = await client.query<{ found: boolean }>("select to_regclass('public.club') is not null as found");
    if (!found.rows[0]?.found) return 0;
    const { rows } = await client.query<{ n: number }>("select count(*)::int as n from public.club");
    return rows[0]?.n ?? 0;
  });
}
