// Health Center follow-up patterns.
//
// Duty staff see who is / was in the Health Center today. This module
// answers the slower question for the counseling / dorm follow-up: which
// students keep ending up there? A "school day in HC" is any weekday on
// which a student spent at least HC_DAY_MIN_MINUTES of the 08:00–16:30
// school day in a Health Center location or on a rest pass.
//
// A student is flagged when they have HC_FOLLOWUP_DAYS or more such days
// inside the look-back window; "streak" when those days include
// HC_FOLLOWUP_DAYS school days in a row (weekends don't break a streak).

import { TZDate } from "@date-fns/tz";

import { hcSchoolDayWindow } from "@/lib/dates";
import type { OrahLocationRecord } from "@/types/orah";

const TZ = "Europe/Zurich";

export const HC_FOLLOWUP_WINDOW_DAYS = 14;
export const HC_FOLLOWUP_DAYS = 3;
export const HC_DAY_MIN_MINUTES = 30;

export interface HcInterval {
  studentId: number;
  inMs: number;
  outMs: number;
}

export interface HcPattern {
  studentId: number;
  // YYYY-MM-DD (Europe/Zurich), oldest first.
  days: string[];
  dayCount: number;
  // Longest run of consecutive school days.
  streak: number;
  level: "streak" | "repeat";
}

function dayKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

// Weekdays (Mon–Fri) in the `windowDays` calendar days ending today,
// oldest first. Each entry carries that day's school-day window.
export function schoolDaysInWindow(
  now: Date = new Date(),
  windowDays: number = HC_FOLLOWUP_WINDOW_DAYS,
): Array<{ key: string; startMs: number; endMs: number }> {
  const out: Array<{ key: string; startMs: number; endMs: number }> = [];
  for (let back = windowDays - 1; back >= 0; back -= 1) {
    const day = new TZDate(now, TZ);
    day.setDate(day.getDate() - back);
    day.setHours(12, 0, 0, 0);
    const dow = day.getDay();
    if (dow === 0 || dow === 6) continue;
    const { start, end } = hcSchoolDayWindow(new Date(day.getTime()));
    out.push({
      key: dayKey(new Date(day.getTime())),
      startMs: start.getTime(),
      endMs: end.getTime(),
    });
  }
  return out;
}

// Start of the look-back window: 00:00 Zurich, `windowDays - 1` days ago.
export function hcPatternWindowStart(
  now: Date = new Date(),
  windowDays: number = HC_FOLLOWUP_WINDOW_DAYS,
): Date {
  const start = new TZDate(now, TZ);
  start.setDate(start.getDate() - (windowDays - 1));
  start.setHours(0, 0, 0, 0);
  return new Date(start.getTime());
}

// Turn a raw location-record timeline into per-student HC stays.
//
// Orah does not always emit an "out" for the HC location: a pass that ends
// simply opens a new "in" somewhere else. So any later record for the same
// student closes an open HC stay. A stay that is never closed is trusted
// only if get-current still shows the student in HC; otherwise we don't
// know when it ended and count it only up to the end of that school day.
export function buildHcIntervals(
  records: OrahLocationRecord[],
  isHc: (loc?: { id: number; name?: string }) => boolean,
  current: OrahLocationRecord[],
  windowStartMs: number,
  nowMs: number,
): HcInterval[] {
  const byStudent = new Map<number, OrahLocationRecord[]>();
  const seen = new Set<number>();
  for (const r of records) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    const t = Date.parse(r.record_time);
    if (!Number.isFinite(t) || t > nowMs) continue;
    const list = byStudent.get(r.student.id);
    if (list) list.push(r);
    else byStudent.set(r.student.id, [r]);
  }

  const inHcNow = new Map<number, OrahLocationRecord>();
  for (const r of current) {
    if (r.type === "in" && isHc(r.location)) inHcNow.set(r.student.id, r);
  }

  const out: HcInterval[] = [];
  const studentIds = new Set<number>([...byStudent.keys(), ...inHcNow.keys()]);

  for (const studentId of studentIds) {
    const events = (byStudent.get(studentId) ?? []).sort(
      (a, b) => a.record_time.localeCompare(b.record_time) || a.id - b.id,
    );
    let openMs: number | null = null;
    let sawAny = false;
    for (const e of events) {
      const t = Date.parse(e.record_time);
      const hc = isHc(e.location);
      if (e.type === "in" && hc) {
        if (openMs === null) openMs = t;
      } else if (openMs !== null) {
        // Any other record (HC out, transit, in elsewhere) ends the stay.
        out.push({ studentId, inMs: openMs, outMs: t });
        openMs = null;
      } else if (e.type === "out" && hc && !sawAny) {
        // Left HC with no "in" in range: there since before the window.
        out.push({ studentId, inMs: windowStartMs, outMs: t });
      }
      sawAny = true;
    }

    const stillIn = inHcNow.get(studentId);
    if (openMs !== null) {
      if (stillIn) {
        out.push({ studentId, inMs: openMs, outMs: nowMs });
      } else {
        const { end } = hcSchoolDayWindow(new Date(openMs));
        out.push({
          studentId,
          inMs: openMs,
          outMs: Math.min(nowMs, Math.max(openMs, end.getTime())),
        });
      }
    } else if (stillIn) {
      // In HC per get-current with nothing open in the timeline: use the
      // current record's own time (it may pre-date the window).
      const t = Date.parse(stillIn.record_time);
      const lastOut = out
        .filter((i) => i.studentId === studentId)
        .reduce((m, i) => Math.max(m, i.outMs), 0);
      const inMs = Math.max(
        Number.isFinite(t) ? t : windowStartMs,
        windowStartMs,
        lastOut,
      );
      if (inMs < nowMs) out.push({ studentId, inMs, outMs: nowMs });
    }
  }
  return out;
}

function longestRun(flags: boolean[]): number {
  let best = 0;
  let run = 0;
  for (const f of flags) {
    run = f ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
}

// Students with HC_FOLLOWUP_DAYS or more school days in HC in the window.
export function hcPatterns(
  intervals: HcInterval[],
  now: Date = new Date(),
  opts: { windowDays?: number; minDays?: number; minMinutes?: number } = {},
): HcPattern[] {
  const minDays = opts.minDays ?? HC_FOLLOWUP_DAYS;
  const minMinutes = opts.minMinutes ?? HC_DAY_MIN_MINUTES;
  const days = schoolDaysInWindow(now, opts.windowDays);
  const nowMs = now.getTime();

  const byStudent = new Map<number, HcInterval[]>();
  for (const it of intervals) {
    const list = byStudent.get(it.studentId);
    if (list) list.push(it);
    else byStudent.set(it.studentId, [it]);
  }

  const out: HcPattern[] = [];
  for (const [studentId, list] of byStudent) {
    const flags = days.map((d) => {
      const winEnd = Math.min(d.endMs, nowMs);
      let ms = 0;
      for (const it of list) {
        ms += Math.max(
          0,
          Math.min(it.outMs, winEnd) - Math.max(it.inMs, d.startMs),
        );
      }
      return ms / 60_000 >= minMinutes;
    });
    const hit = days.filter((_, i) => flags[i]).map((d) => d.key);
    if (hit.length < minDays) continue;
    const streak = longestRun(flags);
    out.push({
      studentId,
      days: hit,
      dayCount: hit.length,
      streak,
      level: streak >= minDays ? "streak" : "repeat",
    });
  }

  return out.sort(
    (a, b) =>
      Number(b.level === "streak") - Number(a.level === "streak") ||
      b.dayCount - a.dayCount ||
      b.streak - a.streak,
  );
}
