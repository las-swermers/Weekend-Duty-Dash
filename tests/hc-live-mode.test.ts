import { describe, expect, it } from "vitest";
import {
  hcLiveMode,
  hcSchoolDayOverlapMinutes,
  hcSchoolDayWindow,
} from "@/lib/dates";

// 9 December 2026 is a Wednesday; Zurich is UTC+1 in winter, UTC+2 in summer.
const zurich = (hhmm: string, date = "2026-12-09", offset = "+01:00") =>
  new Date(`${date}T${hhmm}:00${offset}`);

describe("live Health Center evening mode", () => {
  it("is live during the school day and switches at 16:30", () => {
    expect(hcLiveMode(zurich("08:00"))).toBe("live");
    expect(hcLiveMode(zurich("16:29"))).toBe("live");
    expect(hcLiveMode(zurich("16:30"))).toBe("evening");
    expect(hcLiveMode(zurich("23:59"))).toBe("evening");
  });

  it("switches back to live at midnight", () => {
    expect(hcLiveMode(zurich("00:00", "2026-12-10"))).toBe("live");
    expect(hcLiveMode(zurich("04:30", "2026-12-10"))).toBe("live");
  });

  it("follows Zurich local time in summer too", () => {
    expect(hcLiveMode(zurich("16:29", "2026-06-10", "+02:00"))).toBe("live");
    expect(hcLiveMode(zurich("16:30", "2026-06-10", "+02:00"))).toBe("evening");
  });

  it("uses an 08:00–16:30 school-day window", () => {
    const { start, end } = hcSchoolDayWindow(zurich("19:00"));
    expect(start.getTime()).toBe(zurich("08:00").getTime());
    expect(end.getTime()).toBe(zurich("16:30").getTime());
  });

  it("counts only the part of a stay inside the school day", () => {
    const now = zurich("19:00");
    const ms = (t: string) => zurich(t).getTime();
    // In since before school, out mid-morning.
    expect(
      hcSchoolDayOverlapMinutes([{ inMs: ms("06:00"), outMs: ms("10:00") }], now),
    ).toBe(120);
    // Two visits, the second running past the end of the day.
    expect(
      hcSchoolDayOverlapMinutes(
        [
          { inMs: ms("09:00"), outMs: ms("09:30") },
          { inMs: ms("15:30"), outMs: ms("18:00") },
        ],
        now,
      ),
    ).toBe(90);
    // Evening-only visit does not count as a school-day stay.
    expect(
      hcSchoolDayOverlapMinutes([{ inMs: ms("17:00"), outMs: ms("18:00") }], now),
    ).toBe(0);
  });

  it("never counts school-day time that has not happened yet", () => {
    const now = zurich("10:00");
    const ms = (t: string) => zurich(t).getTime();
    expect(
      hcSchoolDayOverlapMinutes([{ inMs: ms("09:00"), outMs: ms("16:30") }], now),
    ).toBe(60);
  });
});
