// Tests only. Before the end-to-end server starts: drops and creates the database DATABASE_URL names, so
// every run starts from a fresh install, and writes a test master key to MYARC_KEY_PATH.
// playwright.config.ts points both at their end-to-end places.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import pg from "pg";

const keyPath = process.env.MYARC_KEY_PATH!;
mkdirSync(dirname(keyPath), { recursive: true });
writeFileSync(keyPath, randomBytes(32).toString("base64"), { mode: 0o600 });

const target = new URL(process.env.DATABASE_URL!);
const name = target.pathname.slice(1);
if (!/^myarc_e2e$/.test(name)) throw new Error(`Refusing to recreate ${name}: only myarc_e2e`);
const admin = new URL(target);
admin.pathname = "/postgres";
const client = new pg.Client({ connectionString: admin.toString() });
await client.connect();
try {
  await client.query(`drop database if exists ${name} with (force)`);
  await client.query(`create database ${name}`);
} finally {
  await client.end();
}
