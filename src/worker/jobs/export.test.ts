// The data export (docs/specs/data-export.md): a sample club is exported, the zip is opened with
// unzip and its CSV parsed back. Sample data only (callsign N0CALL).
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, getTableName, isTable } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import messages from "../../../messages/en-US.json" with { type: "json" };
import { club, person, setting, withClub } from "@/db";
import * as schema from "@/db/schema";
import { migrate } from "@/db/migrate";
import { EXCLUDED_TABLES, EXPORT_TABLES, exportColumns, readExport, toCsv } from "@/lib/export";
import type { JobContext } from "@/lib/jobs";
import { createPosition, movePosition } from "@/lib/positions";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { handlers } from "../handlers.ts";
import { EXPORT_JOB, exportJob } from "./export.ts";

const dir = mkdtempSync(join(tmpdir(), "myarc-export-test-"));
const clubId = randomUUID();
const otherClubId = randomUUID();
const SECRET = "sample-smtp-password-N0CALL";
const TRICKY_NAME = 'N0CALL "Sample", Ham\nSecond line';
const columns: Record<string, string> = messages.dataExport.columns;

/** A small RFC 4180 parser, independent of the writer. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted && c === '"' && text[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (c === '"') {
      quoted = !quoted;
    } else if (!quoted && c === ",") {
      row.push(cell);
      cell = "";
    } else if (!quoted && c === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else {
      cell += c;
    }
  }
  return rows;
}

async function runExport(id = randomUUID()): Promise<{ id: string; zipPath: string }> {
  await withClub(clubId, (tx) => exportJob({ id, name: EXPORT_JOB, clubId, payload: {}, attempt: 1, tx } as JobContext<unknown>));
  const bytes = await withClub(clubId, (tx) => readExport(tx, clubId, id));
  const zipPath = join(dir, `${id}.zip`);
  writeFileSync(zipPath, bytes!);
  return { id, zipPath };
}

const unzip = (zipPath: string, ...args: string[]) => execFileSync("unzip", [...args, zipPath], { encoding: "utf8" });
const entry = (zipPath: string, name: string) => execFileSync("unzip", ["-p", zipPath, name], { encoding: "utf8" });

beforeAll(async () => {
  writeFileSync(join(dir, "master"), generateMasterKey());
  process.env.MYARC_KEY_PATH = join(dir, "master");
  await migrate();
  await withClub(clubId, async (tx) => {
    await tx.insert(club).values({ id: clubId, name: "Sample Radio Club" });
    const [row] = await tx.insert(person).values({ clubId, name: TRICKY_NAME, email: "n0call@example.org" }).returning();
    const positionId = await createPosition(tx, "system", "President");
    await movePosition(tx, "system", positionId, row!.id, "2026-01-01");
  });
  await withClub(otherClubId, async (tx) => {
    await tx.insert(club).values({ id: otherClubId, name: "Other Sample Club" });
    await tx.insert(person).values({ clubId: otherClubId, name: "N1CALL Other", email: "n1call@example.org" });
  });
  await setSetting(clubId, "uploads.path", join(dir, "uploads"));
  await setSetting(clubId, "email.smtpPassword", SECRET);
});

afterAll(async () => {
  for (const id of [clubId, otherClubId]) await withClub(id, (tx) => tx.delete(setting).where(eq(setting.clubId, id)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe("the data export", () => {
  it("is a worker job", () => {
    expect(handlers.find((h) => h.name === EXPORT_JOB)?.handler).toBe(exportJob);
  });

  it("writes one CSV and one JSON file per table", async () => {
    const { zipPath } = await runExport();
    const names = unzip(zipPath, "-Z1").trim().split("\n").sort();
    const expected = EXPORT_TABLES.flatMap((t) => [`${getTableName(t)}.csv`, `${getTableName(t)}.json`]).sort();
    expect(names).toEqual(expected);
  });

  it("parses the CSV back: BOM, plain-word headers, RFC 4180 quoting and ISO dates", async () => {
    const { zipPath } = await runExport();
    const csv = entry(zipPath, "person.csv");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const [header, ...rows] = parseCsv(csv.slice(1));
    expect(header).toEqual(["ID", "Name", "Email", "Phone", "Address", "Sign-in ID", "Created at"]);
    expect(rows).toHaveLength(1);
    const json = JSON.parse(entry(zipPath, "person.json")) as Record<string, unknown>[];
    expect(rows[0]).toEqual([json[0]!.id, TRICKY_NAME, "n0call@example.org", "", "", "", json[0]!.created_at]);
    expect(rows[0]![6]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const terms = parseCsv(entry(zipPath, "position_term.csv").slice(1));
    expect(terms[0]).toContain("Start date");
    expect(terms[1]![terms[0]!.indexOf("Start date")]).toBe("2026-01-01");
  });

  it("holds only the club's own rows and never a secret setting", async () => {
    const { zipPath } = await runExport();
    const all = EXPORT_TABLES.map((t) => entry(zipPath, `${getTableName(t)}.csv`) + entry(zipPath, `${getTableName(t)}.json`)).join("\n");
    expect(all).toContain("Sample Radio Club");
    expect(all).not.toContain("Other Sample Club");
    expect(all).not.toContain("N1CALL");
    expect(all).not.toContain(otherClubId);
    expect(all).not.toContain(SECRET);
    const settings = JSON.parse(entry(zipPath, "setting.json")) as { key: string }[];
    expect(settings.map((s) => s.key)).toContain("uploads.path");
    expect(settings.map((s) => s.key)).not.toContain("email.smtpPassword");
  });

  it("keeps only the newest export", async () => {
    const first = await runExport();
    await runExport();
    expect(await withClub(clubId, (tx) => readExport(tx, clubId, first.id))).toBeNull();
    expect(existsSync(join(dir, "uploads", clubId, "exports", `myarc-export-${first.id}.zip`))).toBe(false);
  });

  it("covers every table in the schema: exported or excluded as a sign-in table", () => {
    const all = Object.values(schema).filter((value) => isTable(value)).map((t) => getTableName(t));
    const covered = [...EXPORT_TABLES.map((t) => getTableName(t)), ...EXCLUDED_TABLES];
    expect(all.filter((name) => !covered.includes(name))).toEqual([]);
  });

  it("has a plain-word header in the message file for every exported column", () => {
    const missing = EXPORT_TABLES.flatMap((t) => exportColumns(t).map((c) => c.name)).filter((name) => !columns[name]);
    expect(missing).toEqual([]);
  });
});

describe("toCsv", () => {
  it("quotes fields with commas, quotes or line breaks and guards against formulas", () => {
    const csv = toCsv(["A", "B"], [["a,b", 'say "hi"'], ["=SUM(A1)", null], [new Date("2026-12-27T03:00:00Z"), { k: 1 }]]);
    expect(csv).toBe('\uFEFFA,B\r\n"a,b","say ""hi"""\r\n\'=SUM(A1),\r\n2026-12-27T03:00:00.000Z,"{""k"":1}"\r\n');
  });
});
