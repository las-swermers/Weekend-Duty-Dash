import { afterEach, describe, expect, it } from "vitest";
import {
  isOffCampusLate,
  isWatchlistExpiringSoon,
  offCampusLateAfter,
} from "@/lib/dates";
import {
  buildHcIntervals,
  hcPatterns,
  schoolDaysInWindow,
  type HcInterval,
} from "@/lib/hc-patterns";
import type { OrahLocationRecord } from "@/types/orah";

// Thursday 10 December 2026, Zurich winter time (UTC+1).
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+01:00`);
const NOW = at("2026-12-10", "19:00");
const HC = { id: 10, name: "Savoy Health Center" };
const DORM = { id: 1, name: "Signed In" };
const isHc = (loc?: { id: number }) => loc?.id === HC.id;

let nextId = 1;
const rec = (
  student: number,
  type: "in" | "out",
  location: { id: number; name: string },
  when: Date,
): OrahLocationRecord => ({
  model: "location_record",
  id: nextId++,
  type,
  record_time: when.toISOString(),
  location,
  student: { id: student },
  created_at: when.toISOString(),
  updated_at: when.toISOString(),
});

const stay = (student: number, date: string, from: string, to: string): HcInterval => ({
  studentId: student,
  inMs: at(date, from).getTime(),
  outMs: at(date, to).getTime(),
});

describe("Health Center follow-up patterns", () => {
  it("lists only weekdays in the 14-day window", () => {
    const days = schoolDaysInWindow(NOW);
    expect(days).toHaveLength(10);
    expect(days[0]!.key).toBe("2026-11-27");
    expect(days.at(-1)!.key).toBe("2026-12-10");
    expect(days.map((d) => d.key)).not.toContain("2026-12-05");
  });

  it("flags three school days in a row as a streak, across a weekend", () => {
    const out = hcPatterns(
      [
        stay(1, "2026-12-04", "09:00", "12:00"), // Fri
        stay(1, "2026-12-07", "09:00", "12:00"), // Mon
        stay(1, "2026-12-08", "09:00", "12:00"), // Tue
      ],
      NOW,
    );
    expect(out).toEqual([
      {
        studentId: 1,
        days: ["2026-12-04", "2026-12-07", "2026-12-08"],
        dayCount: 3,
        streak: 3,
        level: "streak",
      },
    ]);
  });

  it("flags three scattered days as repeat visits", () => {
    const out = hcPatterns(
      [
        stay(2, "2026-11-30", "10:00", "11:00"),
        stay(2, "2026-12-03", "10:00", "11:00"),
        stay(2, "2026-12-09", "10:00", "11:00"),
      ],
      NOW,
    );
    expect(out[0]).toMatchObject({ dayCount: 3, streak: 1, level: "repeat" });
  });

  it("ignores short drop-ins, evenings, weekends and two-day stays", () => {
    const out = hcPatterns(
      [
        stay(3, "2026-12-07", "09:00", "09:10"), // 10 minutes
        stay(3, "2026-12-08", "18:00", "21:00"), // after school
        stay(3, "2026-12-05", "09:00", "15:00"), // Saturday
        stay(3, "2026-12-09", "09:00", "15:00"),
        stay(3, "2026-12-10", "09:00", "15:00"),
      ],
      NOW,
    );
    expect(out).toEqual([]);
  });

  it("puts streaks ahead of repeat visits", () => {
    const out = hcPatterns(
      [
        stay(2, "2026-11-30", "10:00", "11:00"),
        stay(2, "2026-12-02", "10:00", "11:00"),
        stay(2, "2026-12-04", "10:00", "11:00"),
        stay(2, "2026-12-09", "10:00", "11:00"),
        stay(1, "2026-12-08", "09:00", "12:00"),
        stay(1, "2026-12-09", "09:00", "12:00"),
        stay(1, "2026-12-10", "09:00", "12:00"),
      ],
      NOW,
    );
    expect(out.map((p) => p.studentId)).toEqual([1, 2]);
  });
});

describe("Health Center stays from the Orah timeline", () => {
  const windowStart = at("2026-11-27", "00:00").getTime();
  const build = (records: OrahLocationRecord[], current: OrahLocationRecord[] = []) =>
    buildHcIntervals(records, isHc, current, windowStart, NOW.getTime());

  it("pairs an in with its out", () => {
    const out = build([
      rec(1, "in", HC, at("2026-12-08", "09:00")),
      rec(1, "out", HC, at("2026-12-08", "11:30")),
    ]);
    expect(out).toEqual([stay(1, "2026-12-08", "09:00", "11:30")]);
  });

  it("closes a stay when the student signs in somewhere else", () => {
    const out = build([
      rec(1, "in", HC, at("2026-12-08", "09:00")),
      rec(1, "in", DORM, at("2026-12-08", "13:00")),
    ]);
    expect(out).toEqual([stay(1, "2026-12-08", "09:00", "13:00")]);
  });

  it("runs an open stay to now only when Orah still shows the student in HC", () => {
    const open = rec(1, "in", HC, at("2026-12-10", "09:00"));
    expect(build([open], [open])).toEqual([
      { studentId: 1, inMs: at("2026-12-10", "09:00").getTime(), outMs: NOW.getTime() },
    ]);
    // Never closed and no longer in HC: counted to the end of that school day.
    const stale = rec(2, "in", HC, at("2026-12-07", "09:00"));
    expect(build([stale])).toEqual([stay(2, "2026-12-07", "09:00", "16:30")]);
  });

  it("treats an out with no in as in since before the window", () => {
    const out = build([rec(1, "out", HC, at("2026-11-27", "10:00"))]);
    expect(out).toEqual([
      { studentId: 1, inMs: windowStart, outMs: at("2026-11-27", "10:00").getTime() },
    ]);
  });
});

describe("watchlist expiry and late off-campus", () => {
  afterEach(() => {
    delete process.env.OFF_CAMPUS_LATE_AFTER;
  });

  it("flags only watchlist flags that expire within 48 hours", () => {
    const iso = (d: Date) => d.toISOString();
    expect(isWatchlistExpiringSoon(iso(at("2026-12-11", "19:00")), NOW)).toBe(true);
    expect(isWatchlistExpiringSoon(iso(at("2026-12-12", "19:00")), NOW)).toBe(true);
    expect(isWatchlistExpiringSoon(iso(at("2026-12-12", "19:01")), NOW)).toBe(false);
    expect(isWatchlistExpiringSoon(iso(at("2026-12-10", "18:00")), NOW)).toBe(false);
    expect(isWatchlistExpiringSoon(null, NOW)).toBe(false);
    expect(isWatchlistExpiringSoon("not a date", NOW)).toBe(false);
  });

  it("is late from 22:00 until 05:00 by default", () => {
    expect(isOffCampusLate(at("2026-12-10", "21:59"))).toBe(false);
    expect(isOffCampusLate(at("2026-12-10", "22:00"))).toBe(true);
    expect(isOffCampusLate(at("2026-12-11", "04:59"))).toBe(true);
    expect(isOffCampusLate(at("2026-12-11", "05:00"))).toBe(false);
  });

  it("honours OFF_CAMPUS_LATE_AFTER and ignores a bad value", () => {
    process.env.OFF_CAMPUS_LATE_AFTER = "21:30";
    expect(offCampusLateAfter().label).toBe("21:30");
    expect(isOffCampusLate(at("2026-12-10", "21:30"))).toBe(true);
    process.env.OFF_CAMPUS_LATE_AFTER = "late";
    expect(offCampusLateAfter().label).toBe("22:00");
  });
});
