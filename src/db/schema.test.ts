import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as schema from "./schema/index.ts";

// Tables that are allowed to have no club_id column. Keep this list short.
const NO_CLUB_ID = new Set(["club", "fcc_license"]); // fcc_license: public FCC data shared by every club (docs/specs/fcc-license-data.md)

const tables = (Object.values(schema) as unknown[])
  .filter((value): value is PgTable => is(value, PgTable))
  .map((table) => getTableConfig(table));

describe("schema", () => {
  it("has a club table", () => {
    expect(tables.map((t) => t.name)).toContain("club");
  });

  it.each(tables.filter((t) => !NO_CLUB_ID.has(t.name)).map((t) => [t.name, t] as const))(
    "%s has a non-null club_id that references club.id",
    (_name, table) => {
      const column = table.columns.find((c) => c.name === "club_id");
      expect(column, "club_id column").toBeDefined();
      expect(column?.notNull, "club_id is not null").toBe(true);
      const references = table.foreignKeys.map((fk) => fk.reference());
      expect(
        references.some(
          (ref) =>
            ref.columns.map((c) => c.name).join() === "club_id" &&
            getTableConfig(ref.foreignTable).name === "club" &&
            ref.foreignColumns.map((c) => c.name).join() === "id",
        ),
        "foreign key club_id -> club.id",
      ).toBe(true);
    },
  );

  it.each(tables.map((t) => [t.name, t] as const))("%s has a club row-level-security policy", (_name, table) => {
    expect(table.policies.length).toBeGreaterThan(0);
  });
});
