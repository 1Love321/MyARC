import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { club, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { writeSetting } from "@/lib/settings";
import { clubDate, termFor, termForClub, type TermRules } from ".";

const calendar: TermRules = { termMonths: 12, renewalModel: "calendar_year", proration: "none", priceCents: 2400 };
const fiscal: TermRules = { ...calendar, renewalModel: "fiscal_year" };
const anniversary: TermRules = { ...calendar, renewalModel: "anniversary" };
const monthly = (rules: TermRules): TermRules => ({ ...rules, proration: "monthly" });

describe("termFor: calendar year", () => {
  it.each([
    ["2027-03-10", "2027-01-01", "2027-12-31"],
    ["2027-01-01", "2027-01-01", "2027-12-31"],
    ["2027-12-31", "2027-01-01", "2027-12-31"],
    ["2028-02-29", "2028-01-01", "2028-12-31"],
  ])("joining on %s runs %s to %s at full price", (join, start, end) => {
    expect(termFor(calendar, join, 1)).toEqual({ start, end, priceCents: 2400 });
  });

  it("runs whole years for a multi-year type", () => {
    expect(termFor({ ...calendar, termMonths: 24 }, "2027-06-01", 1)).toEqual({ start: "2027-01-01", end: "2028-12-31", priceCents: 2400 });
  });

  it.each([
    ["2027-01-31", 2400],
    ["2027-10-15", 600],
    ["2027-12-31", 200],
    ["2028-02-29", 2200],
  ])("prorates monthly: joining on %s costs %i cents", (join, price) => {
    expect(termFor(monthly(calendar), join, 1).priceCents).toBe(price);
  });

  it("rounds a prorated price half up to the cent", () => {
    // 1000 × 7 / 12 = 583.33…; 1001 × 6 / 12 = 500.5.
    expect(termFor({ ...monthly(calendar), priceCents: 1000 }, "2027-06-01", 1).priceCents).toBe(583);
    expect(termFor({ ...monthly(calendar), priceCents: 1001 }, "2027-07-01", 1).priceCents).toBe(501);
  });

  it("prorates over the whole term of a multi-year type", () => {
    // Joining in July 2028 starts a term to 2029-12-31: 18 of 24 months.
    expect(termFor({ ...monthly(calendar), termMonths: 24, priceCents: 4800 }, "2028-07-15", 1).priceCents).toBe(3600);
  });

  it("keeps a free type free", () => {
    expect(termFor({ ...monthly(calendar), priceCents: 0 }, "2027-10-15", 1)).toEqual({ start: "2027-01-01", end: "2027-12-31", priceCents: 0 });
  });
});

describe("termFor: fiscal year starting in July", () => {
  it.each([
    ["2027-03-10", "2026-07-01", "2027-06-30"],
    ["2027-06-30", "2026-07-01", "2027-06-30"],
    ["2027-07-01", "2027-07-01", "2028-06-30"],
    ["2027-12-31", "2027-07-01", "2028-06-30"],
    ["2028-01-01", "2027-07-01", "2028-06-30"],
    ["2028-02-29", "2027-07-01", "2028-06-30"],
  ])("joining on %s runs %s to %s", (join, start, end) => {
    expect(termFor(fiscal, join, 7)).toEqual({ start, end, priceCents: 2400 });
  });

  it.each([
    ["2027-07-01", 2400],
    ["2027-12-31", 1400],
    ["2028-01-01", 1200],
    ["2028-06-30", 200],
  ])("prorates monthly: joining on %s costs %i cents", (join, price) => {
    expect(termFor(monthly(fiscal), join, 7).priceCents).toBe(price);
  });

  it("matches the calendar year when the fiscal year starts in January", () => {
    expect(termFor(fiscal, "2027-03-10", 1)).toEqual(termFor(calendar, "2027-03-10", 1));
  });
});

describe("termFor: anniversary", () => {
  it.each([
    [12, "2027-03-10", "2028-03-09"],
    [12, "2027-01-01", "2027-12-31"],
    [12, "2027-12-31", "2028-12-30"],
    [12, "2028-02-29", "2029-02-28"],
    [12, "2027-03-01", "2028-02-29"],
    [48, "2028-02-29", "2032-02-28"],
    [1, "2027-01-31", "2027-02-28"],
    [1, "2028-01-31", "2028-02-29"],
    [1, "2027-12-15", "2028-01-14"],
    [6, "2027-08-31", "2028-02-29"],
  ])("a %i-month term joined on %s ends on %s at full price", (termMonths, join, end) => {
    expect(termFor({ ...anniversary, termMonths }, join, 7)).toEqual({ start: join, end, priceCents: 2400 });
  });
});

describe("termFor: never expires", () => {
  it.each(["calendar_year", "fiscal_year", "anniversary"] as const)("starts on the join date with no end under %s", (renewalModel) => {
    expect(termFor({ termMonths: null, renewalModel, proration: "monthly", priceCents: 0 }, "2027-10-15", 7)).toEqual({
      start: "2027-10-15",
      end: null,
      priceCents: 0,
    });
  });
});

describe("termFor: input checks", () => {
  it.each(["2027-02-29", "2027-13-01", "27-01-01", ""])("rejects the join date %j", (join) => {
    expect(() => termFor(calendar, join, 1)).toThrow(RangeError);
  });

  it.each([0, 13, 1.5])("rejects fiscal year start %s", (month) => {
    expect(() => termFor(fiscal, "2027-03-10", month)).toThrow(RangeError);
  });
});

describe("clubDate", () => {
  it.each([
    ["2027-01-01T05:00:00Z", "America/Phoenix", "2026-12-31"],
    ["2027-01-01T07:00:00Z", "America/Phoenix", "2027-01-01"],
    ["2027-01-01T05:00:00Z", "UTC", "2027-01-01"],
    ["2028-02-28T23:30:00Z", "Pacific/Auckland", "2028-02-29"],
  ])("at %s in %s is %s", (instant, zone, date) => {
    expect(clubDate(new Date(instant), zone)).toBe(date);
  });
});

describe("termForClub", () => {
  const clubId = randomUUID();

  beforeAll(async () => {
    await migrate();
    await withClub(clubId, async (tx) => {
      await tx.insert(club).values({ id: clubId, name: "Sample Club" });
      await writeSetting(tx, clubId, "club.timeZone", "America/Phoenix");
      await writeSetting(tx, clubId, "club.fiscalYearStart", 7);
    });
  });

  it("uses the club's time zone and fiscal year start", async () => {
    // 2027-07-01T05:00Z is still 30 June in Phoenix, the last day of the 2026 fiscal year.
    const term = await withClub(clubId, (tx) => termForClub(tx, clubId, monthly(fiscal), new Date("2027-07-01T05:00:00Z")));
    expect(term).toEqual({ start: "2026-07-01", end: "2027-06-30", priceCents: 200 });
  });

  it("uses the defaults, January and UTC, for a club without the settings", async () => {
    const other = randomUUID();
    const term = await withClub(other, async (tx) => {
      await tx.insert(club).values({ id: other, name: "Sample Club" });
      return termForClub(tx, other, fiscal, new Date("2027-01-01T05:00:00Z"));
    });
    expect(term).toEqual({ start: "2027-01-01", end: "2027-12-31", priceCents: 2400 });
  });
});
