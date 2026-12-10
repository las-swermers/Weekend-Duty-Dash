// Health Center follow-up list: students who spent part of the school day
// in a Health Center location or on a rest pass on 3 or more school days in
// the last 14 days. Shown in the Warnings review tab so a follow-up
// conversation can be had — it is deliberately not on the duty screens.

import { NextResponse } from "next/server";

import {
  HC_DAY_MIN_MINUTES,
  HC_FOLLOWUP_DAYS,
  HC_FOLLOWUP_WINDOW_DAYS,
  buildHcIntervals,
  hcPatternWindowStart,
  hcPatterns,
} from "@/lib/hc-patterns";
import { OrahError, isMockMode, orahCall } from "@/lib/orah";
import {
  buildHouseMap,
  buildStudentMap,
  listHouses,
  listLocationRecordTimeline,
  listStudents,
  resolveHealthCenterLocationIds,
  studentDisplayName,
} from "@/lib/orah-resources";
import { requireWarningsAccess } from "@/lib/warnings-auth";
import type { OrahEnvelope, OrahLocationRecord } from "@/types/orah";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 500;
const MAX_PAGES = 40;

function parseIdList(env: string | undefined): number[] {
  if (!env) return [];
  return env
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map(Number);
}

export async function GET() {
  const access = await requireWarningsAccess();
  if (!access.ok) {
    return NextResponse.json(
      {
        error:
          access.reason === "not-allowlisted"
            ? `${access.email ?? "This account"} is not on the warnings allowlist.`
            : "Unauthorized",
      },
      { status: access.reason === "not-allowlisted" ? 403 : 401 },
    );
  }

  const thresholds = {
    windowDays: HC_FOLLOWUP_WINDOW_DAYS,
    minDays: HC_FOLLOWUP_DAYS,
    minMinutesPerDay: HC_DAY_MIN_MINUTES,
  };

  if (isMockMode()) {
    return NextResponse.json({
      students: [],
      thresholds,
      complete: true,
      pulledAt: new Date().toISOString(),
      source: "mock",
    });
  }

  try {
    const now = new Date();
    const windowStart = hcPatternWindowStart(now);
    // One extra day of lead-in so a stay that began the evening before the
    // window still has its "in" record.
    const fetchStart = new Date(windowStart.getTime() - 24 * 60 * 60 * 1000);

    // Round the query end down to 5 minutes so the cached timeline pages
    // are actually reused between refreshes.
    const FIVE_MIN = 5 * 60 * 1000;
    const queryEnd = new Date(
      Math.floor(now.getTime() / FIVE_MIN) * FIVE_MIN,
    ).toISOString();

    const hc = await resolveHealthCenterLocationIds();
    const hcSet = new Set(hc.ids);
    const restIds = new Set(parseIdList(process.env.HC_REST_LOCATION_IDS));
    const restPattern = (
      process.env.HC_REST_LOCATION_PATTERN ?? "rest"
    ).toLowerCase();
    const isHc = (loc?: { id: number; name?: string }) => {
      if (!loc) return false;
      if (hcSet.has(loc.id) || restIds.has(loc.id)) return true;
      return Boolean(
        restPattern && loc.name?.toLowerCase().includes(restPattern),
      );
    };

    const [timeline, currentResp, students, houses] = await Promise.all([
      listLocationRecordTimeline(fetchStart.toISOString(), queryEnd, {
        pageSize: PAGE_SIZE,
        maxPages: MAX_PAGES,
        revalidate: 300,
      }),
      orahCall<OrahEnvelope<OrahLocationRecord[]>>(
        "/open-api/location-record/get-current",
      ),
      listStudents(),
      listHouses(),
    ]);

    const intervals = buildHcIntervals(
      timeline,
      isHc,
      currentResp.data ?? [],
      windowStart.getTime(),
      now.getTime(),
    );
    const patterns = hcPatterns(intervals, now);

    const studentMap = buildStudentMap(students);
    const houseMap = buildHouseMap(houses);
    const inHcNow = new Set(
      (currentResp.data ?? [])
        .filter((r) => r.type === "in" && isHc(r.location))
        .map((r) => r.student.id),
    );

    const out = patterns.map((p) => {
      const student = studentMap.get(p.studentId);
      const { full, initials } = studentDisplayName(student);
      return {
        id: p.studentId,
        name: full,
        initials,
        dorm: student?.house?.id
          ? houseMap.get(student.house.id) ?? "—"
          : "—",
        yearLevel: student?.year_level ?? null,
        days: p.days,
        dayCount: p.dayCount,
        streak: p.streak,
        level: p.level,
        inNow: inHcNow.has(p.studentId),
      };
    });

    return NextResponse.json({
      students: out,
      thresholds,
      window: {
        startISO: windowStart.toISOString(),
        endISO: now.toISOString(),
      },
      // False when the timeline hit the page cap: the list may then be
      // missing students, so the UI says so rather than implying "none".
      complete: timeline.length < PAGE_SIZE * MAX_PAGES,
      pulledAt: now.toISOString(),
      source: "orah",
    });
  } catch (err) {
    if (err instanceof OrahError) {
      return NextResponse.json(
        { error: err.message, bodyPreview: err.bodyPreview },
        { status: err.status },
      );
    }
    throw err;
  }
}
