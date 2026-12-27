import { describe, expect, it } from "vitest";
import { formatCalendarDate, formatDate, formatDateTime, formatMoney, formatTime } from "./format";

// 2026-03-08 09:30 UTC: the morning US daylight saving time starts.
const instant = new Date("2026-03-08T09:30:00Z");

describe("formatCalendarDate", () => {
  it("shows a YYYY-MM-DD calendar date in the long date style, on the same day", () => {
    expect(formatCalendarDate("2025-01-01")).toBe("January 1, 2025");
    expect(formatCalendarDate("2024-12-31")).toBe("December 31, 2024");
    expect(formatCalendarDate("2025-01-01", { locale: "en-GB" })).toBe("1 January 2025");
  });

  it("rejects anything that is not a real calendar date", () => {
    for (const bad of ["2027-02-30", "2025-1-1", "", "January 1, 2025", "2025-01-01T00:00:00Z"]) {
      expect(() => formatCalendarDate(bad), bad).toThrow(RangeError);
    }
  });
});

describe("date and time helpers", () => {
  it("format in the time zone they are given", () => {
    expect(formatDate(instant, { timeZone: "America/Phoenix" })).toBe("March 8, 2026");
    expect(formatTime(instant, { timeZone: "America/Phoenix" })).toBe("2:30 AM");
    expect(formatTime(instant, { timeZone: "America/New_York" })).toBe("5:30 AM");
    expect(formatTime(instant, { timeZone: "Pacific/Honolulu" })).toBe("11:30 PM");
    expect(formatDate(instant, { timeZone: "Pacific/Honolulu" })).toBe("March 7, 2026");
    expect(formatDateTime(instant, { timeZone: "America/Chicago" })).toBe("March 8, 2026 at 4:30 AM");
  });

  it("reject a time zone that does not exist", () => {
    expect(() => formatDate(instant, { timeZone: "Mars/Olympus_Mons" })).toThrow(RangeError);
  });

  it("reject a missing time zone instead of using the server's", () => {
    expect(() => formatTime(instant, { timeZone: "" })).toThrow(RangeError);
    expect(() => formatDateTime(instant, { timeZone: undefined } as never)).toThrow(RangeError);
  });
});

describe("formatMoney", () => {
  it("formats integer cents as dollars", () => {
    expect(formatMoney(2500)).toBe("$25.00");
    expect(formatMoney(5)).toBe("$0.05");
    expect(formatMoney(-123456)).toBe("-$1,234.56");
    expect(formatMoney(900719925474099)).toBe("$9,007,199,254,740.99");
  });

  it("rejects amounts that are not whole cents", () => {
    expect(() => formatMoney(12.5)).toThrow(RangeError);
    expect(() => formatMoney(Number.NaN)).toThrow(RangeError);
  });
});
