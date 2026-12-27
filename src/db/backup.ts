// Database connection for backups and restores (P0-14). Only src/worker may import this file
// (enforced by ESLint): it works on the whole database, across every club.
import { databaseUrl } from "./client.ts";

export { databaseUrl as backupDatabaseUrl };
