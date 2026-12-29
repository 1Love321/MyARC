import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";
import * as api from "./index.ts";
import * as schema from "./schema/index.ts";

const eslint = new ESLint();
// Loading the lint configuration takes seconds under a full parallel run; pay it here, not inside a timed test.
beforeAll(() => eslint.lintText("", { filePath: "src/app/warm-up.ts" }), 60_000);

async function restrictedImportErrors(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return result!.messages.filter((m) => m.ruleId === "no-restricted-imports");
}

describe("database boundary", () => {
  it("exports withClub and the schema, but no connection or query helper", () => {
    expect(Object.keys(api).sort()).toEqual([...Object.keys(schema), "withClub"].sort());
    expect(Object.keys(api)).toEqual(expect.arrayContaining(["auditEntry", "club", "clubIdColumn", "setting"]));
  });

  it.each([
    'import { getDb } from "@/db/client";',
    'import { getPool } from "../db/client.ts";',
    'import pg from "pg";',
    'import { drizzle } from "drizzle-orm/node-postgres";',
  ])("lint rejects `%s` outside src/db", async (code) => {
    expect(await restrictedImportErrors(code, "src/app/example.ts")).toHaveLength(1);
  });

  it("lint keeps the installer's cross-club helpers to the installer and the scratch database to tests", async () => {
    const installDb = 'import { withNewClub } from "@/db/install";';
    const scratch = 'import { useScratchDatabase } from "@/db/scratch-database";';
    expect(await restrictedImportErrors(installDb, "src/app/example.ts")).toHaveLength(1);
    expect(await restrictedImportErrors(installDb, "src/lib/install/index.ts")).toHaveLength(0);
    expect(await restrictedImportErrors(scratch, "src/lib/install/index.ts")).toHaveLength(1);
    expect(await restrictedImportErrors(scratch, "src/app/example.ts")).toHaveLength(1);
    expect(await restrictedImportErrors(scratch, "src/lib/install/install.test.ts")).toHaveLength(0);
  });

  it("lint allows withClub from @/db outside src/db, and the connection inside src/db", async () => {
    expect(await restrictedImportErrors('import { withClub } from "@/db";', "src/app/example.ts")).toHaveLength(0);
    expect(await restrictedImportErrors('import { getDb } from "./client.ts";', "src/db/example.ts")).toHaveLength(0);
  });
});
