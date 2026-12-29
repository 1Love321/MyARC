import { afterEach, describe, expect, it, vi } from "vitest";
import { clubSchedules, startClubSchedules, type ClubScheduler } from "./club-schedules.ts";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

let scheduler: ClubScheduler | undefined;
afterEach(() => {
  scheduler?.stop();
  vi.useRealTimers();
});

function recorder() {
  const lines: string[] = [];
  return { lines, log: (line: string) => lines.push(line), error: (line: string) => lines.push(`error: ${line}`) };
}

describe("startClubSchedules", () => {
  it("schedules approver emails for every club", () => {
    expect(clubSchedules.map((s) => s.label)).toContain("Approver emails");
  });

  it("returns before any club is scheduled, however many clubs there are", async () => {
    const clubIds = Array.from({ length: 10_000 }, (_, i) => `club-${i}`);
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => (release = resolve));
    const schedule = vi.fn(() => blocked);
    const out = recorder();
    scheduler = startClubSchedules([{ label: "Tests", schedule }], { listClubs: async () => clubIds, ...out });
    expect(schedule).not.toHaveBeenCalled();
    expect(out.lines).toEqual([]);
    release();
    await scheduler.idle();
    expect(schedule).toHaveBeenCalledTimes(10_000);
    expect(out.lines).toEqual(["Tests scheduled for 10000 clubs."]);
  });

  it("schedules each schedule once per club, and clubs that appear later on a later look", async () => {
    vi.useFakeTimers();
    let clubIds: string[] = [];
    const first = vi.fn(async () => {});
    const second = vi.fn(async () => {});
    const out = recorder();
    scheduler = startClubSchedules(
      [
        { label: "Approver emails", schedule: first },
        { label: "Renewal reminders", schedule: second },
      ],
      { intervalMs: 60_000, listClubs: async () => clubIds, ...out },
    );
    await scheduler.idle();
    expect(out.lines).toEqual([
      "Approver emails are scheduled once the install has a club.",
      "Renewal reminders are scheduled once the install has a club.",
    ]);
    clubIds = [A];
    await vi.advanceTimersByTimeAsync(60_000);
    await scheduler.idle();
    clubIds = [A, B];
    await vi.advanceTimersByTimeAsync(60_000);
    await scheduler.idle();
    await vi.advanceTimersByTimeAsync(60_000);
    await scheduler.idle();
    expect(first.mock.calls).toEqual([[A], [B]]);
    expect(second.mock.calls).toEqual([[A], [B]]);
    expect(out.lines.slice(2)).toEqual([
      "Approver emails scheduled for 1 club.",
      "Renewal reminders scheduled for 1 club.",
      "Approver emails scheduled for 1 club.",
      "Renewal reminders scheduled for 1 club.",
    ]);
  });

  it("reports failures in one line and tries those clubs again on the next look", async () => {
    vi.useFakeTimers();
    let failing = true;
    const schedule = vi.fn(async (clubId: string) => {
      if (failing) throw new Error(`queue down for ${clubId}`);
    });
    const out = recorder();
    scheduler = startClubSchedules([{ label: "Approver emails", schedule }], { listClubs: async () => [A, B], ...out });
    await scheduler.idle();
    expect(out.lines).toEqual([`error: Approver emails are not scheduled for 2 clubs: queue down for ${A}`]);
    failing = false;
    await vi.advanceTimersByTimeAsync(60_000);
    await scheduler.idle();
    expect(out.lines.at(-1)).toBe("Approver emails scheduled for 2 clubs.");
    expect(schedule).toHaveBeenCalledTimes(4);
  });

  it("reports when the clubs can't be listed, and lists them again on the next look", async () => {
    vi.useFakeTimers();
    const listClubs = vi.fn<() => Promise<string[]>>().mockRejectedValueOnce(new Error("database down")).mockResolvedValue([A]);
    const schedule = vi.fn(async () => {});
    const out = recorder();
    scheduler = startClubSchedules([{ label: "Approver emails", schedule }], { listClubs, ...out });
    await scheduler.idle();
    expect(out.lines).toEqual(["error: Club schedules are not started: database down"]);
    await vi.advanceTimersByTimeAsync(60_000);
    await scheduler.idle();
    expect(schedule).toHaveBeenCalledWith(A);
  });

  it("stops scheduling once stopped", async () => {
    const schedule = vi.fn(async () => scheduler!.stop());
    scheduler = startClubSchedules([{ label: "Tests", schedule }], { listClubs: async () => [A, B], log: () => {}, error: () => {} });
    await scheduler.idle();
    expect(schedule).toHaveBeenCalledTimes(1);
  });
});
