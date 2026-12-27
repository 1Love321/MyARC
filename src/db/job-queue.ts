// The connection settings for the job queue. Only src/lib/jobs may import this file (enforced
// by ESLint): pg-boss keeps its own tables, and src/lib/jobs scopes every job by its club.
import { databaseUrl } from "./client.ts";

export function jobQueueConnection(): { connectionString: string } {
  return { connectionString: databaseUrl() };
}
