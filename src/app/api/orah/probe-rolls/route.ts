// One-off discovery probe for Orah rolls (evening check-in etc.).
//
// The dashboard has never read roll data, so before building the
// "missed / late to roll 3+ times in 14 days" follow-up flag we need to
// know what LAS's tenant returns: which request shape works, what the
// rolls are called, and how present / late / missed is encoded per student.
//
// Open /api/orah/probe-rolls while signed in and copy the JSON back.
// The output is deliberately structural: field names, value types, and the
// distinct values of status-like fields only. Student names, ids, emails
// and free-text notes are never included, so it is safe to share.

import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { OrahError, orahCall } from "@/lib/orah";

export const dynamic = "force-dynamic";

// Keys whose distinct values are worth seeing and carry no student data.
const ENUM_KEY =
  /(^|_)(status|state|type|result|outcome|method|mode)$|^roll_type_name$|^roll_name$|^model$/i;
// Never descend into / print values for these, whatever their key matches.
const PRIVATE_KEY = /name|email|phone|note|description|comment|sis_id|photo/i;

type Shape = Record<string, unknown>;

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return `array(${v.length})`;
  return typeof v;
}

// Describe a list of objects: every key seen, its value types, distinct
// values for enum-like keys, and the same again for nested objects/arrays.
function describe(items: unknown[], depth = 0): Shape {
  const keys = new Map<
    string,
    { types: Set<string>; values: Set<string>; nested: unknown[] }
  >();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
      let e = keys.get(k);
      if (!e) {
        e = { types: new Set(), values: new Set(), nested: [] };
        keys.set(k, e);
      }
      e.types.add(Array.isArray(v) ? "array" : typeOf(v));
      const enumLike =
        ENUM_KEY.test(k) && (!PRIVATE_KEY.test(k) || /^roll_(type_)?name$/i.test(k));
      if (
        enumLike &&
        (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
      ) {
        if (e.values.size < 25) e.values.add(String(v).slice(0, 60));
      } else if (typeof v === "boolean") {
        e.values.add(String(v));
      }
      if (depth < 3 && v && typeof v === "object") {
        if (Array.isArray(v)) e.nested.push(...v.slice(0, 200));
        else e.nested.push(v);
      }
    }
  }
  const out: Shape = {};
  for (const [k, e] of keys) {
    const entry: Shape = { types: [...e.types] };
    if (e.values.size > 0) entry.values = [...e.values];
    if (e.nested.length > 0) entry.fields = describe(e.nested, depth + 1);
    out[k] = entry;
  }
  return out;
}

function listOf(resp: unknown): unknown[] | null {
  if (resp && typeof resp === "object" && "data" in resp) {
    const d = (resp as { data?: unknown }).data;
    if (Array.isArray(d)) return d;
    if (d && typeof d === "object") return [d];
  }
  return null;
}

async function attempt(path: string, body: unknown) {
  const started = Date.now();
  try {
    const resp = await orahCall(path, body);
    const list = listOf(resp);
    return {
      path,
      body,
      ok: true,
      ms: Date.now() - started,
      count: list?.length ?? null,
      shape: list ? describe(list) : { note: "no data array in response" },
      raw: resp,
    };
  } catch (err) {
    return {
      path,
      body,
      ok: false,
      ms: Date.now() - started,
      status: err instanceof OrahError ? err.status : undefined,
      error: err instanceof Error ? err.message : "unknown",
      // Orah error bodies are validation messages, not student data.
      bodyPreview: err instanceof OrahError ? err.bodyPreview : undefined,
    };
  }
}

export async function GET() {
  const session = await auth();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const start = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const range = { start_date: start };

  // The docs and the other timelines disagree on where paging lives, so
  // try each plausible request shape.
  const timelineBodies: unknown[] = [
    { query: { date_range: range }, page_size: 50, page_index: 0 },
    { query: { date_range: range, page_size: 50, page_index: 0 } },
    {
      query: { status: "All", date_range: range },
      page_size: 50,
      page_index: 0,
    },
    {
      query: { status: "All", date_range: range, page_size: 50, page_index: 0 },
    },
  ];

  const timelines = [];
  let firstId: unknown = null;
  for (const body of timelineBodies) {
    const r = await attempt("/open-api/roll/timeline", body);
    if (r.ok && firstId === null) {
      const list = listOf(r.raw) ?? [];
      const first = list[0] as { id?: unknown } | undefined;
      if (first?.id !== undefined) firstId = first.id;
    }
    timelines.push(r);
  }

  const singles = [];
  if (firstId !== null) {
    for (const body of [
      { query: { id: firstId } },
      { id: firstId },
      { query: { roll_id: firstId } },
    ]) {
      singles.push(await attempt("/open-api/roll/get-single", body));
    }
  }

  // Strip the raw responses: only the structural summary leaves the server.
  const strip = <T extends { raw?: unknown }>(r: T) => {
    const { raw: _raw, ...rest } = r;
    return rest;
  };

  return NextResponse.json({
    probedAt: new Date().toISOString(),
    lookbackDays: 14,
    note: "Structure only: no student names, ids or notes are included.",
    timeline: timelines.map(strip),
    single: singles.map(strip),
  });
}
