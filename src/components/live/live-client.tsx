"use client";

import Link from "next/link";
import { resolveDormSelection } from "@/lib/dorm-selection";
import { ReportsAdminLink } from "@/components/reports/admin-link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import useSWR from "swr";

import { Icon, LASCrest } from "@/components/dashboard/icon";
import { Toast } from "@/components/dashboard/toast";
import type { PastoralEntry } from "@/components/shared/pastoral-row";
import {
  formatCheckIn,
  formatDate,
  formatDateTime,
  formatDuration,
  formatExpiresIn,
  formatTime,
  photoGradient,
} from "@/components/live/format";
import { WarningsTab } from "@/components/live/warnings-tab";
import { signOutAction } from "@/lib/auth-actions";

interface Props {
  userName: string | null;
  todayCategories: string[];
  weekendCategories: string[];
}

interface DormNote {
  id: number;
  date: string;
  studentName: string;
  studentInitials: string;
  dorm: string;
  description: string;
  createdBy: string;
}

interface DormNotesResponse {
  notes: DormNote[];
  configured: boolean;
  categoryName?: string;
}

type DrawerState =
  | { kind: "hc"; item: HCStudent }
  | { kind: "infraction"; item: PastoralEntry }
  | null;

interface HCStudent {
  id: number;
  name: string;
  initials: string;
  dorm: string;
  roomNumber?: string;
  reason: string;
  location: string;
  locationId: number;
  isRestInRoom: boolean;
  status: "in" | "discharged" | "was-in";
  checkInISO: string;
  checkOutISO?: string;
  durationMinutes: number;
  schoolDayMinutes?: number;
  offCampusNow?: string;
}

interface OffCampusStudent {
  id: number;
  name: string;
  dorm: string;
  location: string;
  state: "off_grounds" | "home";
  since: string;
}

interface OffCampusResponse {
  students: OffCampusStudent[];
  late?: boolean;
  lateAfter?: string;
}

// "evening" from the end of the school day (16:30) until midnight: the HC
// tab then reports who was in the Health Center during the day.
type HCMode = "live" | "evening";

const REFRESH_MS = 30_000;

const fetcher = async <T,>(url: string): Promise<T> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
};

type TabKey = "byDorm" | "hc" | "today" | "weekend" | "warnings";

interface Tab {
  key: TabKey;
  label: string;
  titleEm: string;
  sub: string;
  searchPlaceholder: string;
  unit: string;
}

const TABS: Tab[] = [
  {
    key: "byDorm",
    label: "Dorm",
    titleEm: "Overview",
    sub: "your dorm at a glance",
    searchPlaceholder: "Search this dorm…",
    unit: "ITEMS",
  },
  {
    key: "hc",
    label: "Health",
    titleEm: "Center",
    sub: "currently in HC",
    searchPlaceholder: "Search students…",
    unit: "STUDENTS",
  },
  {
    key: "today",
    label: "Today's",
    titleEm: "Infractions",
    sub: "outstanding watchlist",
    searchPlaceholder: "Search infractions…",
    unit: "ENTRIES",
  },
  {
    key: "weekend",
    label: "Weekend",
    titleEm: "Infractions",
    sub: "outstanding watchlist",
    searchPlaceholder: "Search infractions…",
    unit: "ENTRIES",
  },
  {
    key: "warnings",
    label: "Warnings",
    titleEm: "Review",
    sub: "weekly follow-up",
    searchPlaceholder: "Search students…",
    unit: "STUDENTS",
  },
];

function severity(n: number): "low" | "mid" | "high" {
  if (n === 0) return "low";
  if (n <= 2) return "mid";
  return "high";
}

// ─── Top bar ─────────────────────────────────────────────────────

function TopBar({
  userName,
  refreshing,
  onRefresh,
  asOf,
}: {
  userName: string | null;
  refreshing: boolean;
  onRefresh: () => void;
  asOf: string;
}) {
  return (
    <header className="cr-bar">
      <div className="cr-bar__brand">
        <LASCrest size={28} />
        <div>
          <h1 className="cr-bar__title">
            Live <em>Duty</em>
          </h1>
          <div className="cr-bar__subtitle">
            Leysin American School · live snapshot
          </div>
        </div>
      </div>
      <div className="cr-bar__meta">
        <span className="cr-pill">
          <span className="cr-pill__live" /> Live · {asOf}
        </span>
        {userName && (
          <span>
            Welcome <strong>{userName}</strong>
          </span>
        )}
      </div>
      <div className="cr-bar__actions">
        <ReportsAdminLink />
        <Link href="/weekend" className="btn btn--ghost btn--sm">
          <Icon name="folder" size={13} /> Weekend
        </Link>
        <Link href="/analytics" className="btn btn--ghost btn--sm">
          <Icon name="folder" size={13} /> Analytics
        </Link>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={onRefresh}
          title="Refresh"
        >
          <Icon
            name="refresh"
            size={13}
            className={refreshing ? "refresh-spinning" : undefined}
          />
          Refresh
        </button>
        <form action={signOutAction}>
          <button type="submit" className="btn btn--ghost btn--sm">
            Sign out
          </button>
        </form>
      </div>
    </header>
  );
}

// ─── Last-night dorm-notes strip ─────────────────────────────────

function LastNightStrip({ data }: { data?: DormNotesResponse }) {
  if (!data?.configured) return null;
  const notes = data.notes ?? [];
  if (notes.length === 0) return null;
  return (
    <div className="cr-lastnight">
      <div className="cr-lastnight__label">
        <span className="cr-lastnight__dot" />
        Last <em>night</em>
        <span className="cr-lastnight__count">{notes.length} notes</span>
      </div>
      <div className="cr-lastnight__items">
        {notes.map((n) => (
          <div className="cr-lastnight__item" key={n.id}>
            <strong>{n.studentName}</strong>
            <span className="cr-lastnight__sep">·</span>
            <span className="cr-lastnight__dorm">{n.dorm}</span>
            {n.description && (
              <>
                <span className="cr-lastnight__sep">·</span>
                <span className="cr-lastnight__note">{n.description}</span>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Late off-campus strip ───────────────────────────────────────
//
// Shown only late in the evening (server decides, default from 22:00):
// students whose current Orah location is off grounds. Orah's API cannot
// list approved leaves, so this is "who is out", not "who is overdue".

function OffCampusLateStrip({ data }: { data?: OffCampusResponse }) {
  if (!data?.late) return null;
  const out = (data.students ?? []).filter((s) => s.state === "off_grounds");
  if (out.length === 0) return null;
  return (
    <div className="cr-lastnight cr-lastnight--alert">
      <div className="cr-lastnight__label">
        <span className="cr-lastnight__dot" />
        Off campus <em>after {data.lateAfter ?? "22:00"}</em>
        <span className="cr-lastnight__count">
          {out.length} {out.length === 1 ? "student" : "students"}
        </span>
      </div>
      <div className="cr-lastnight__items">
        {out.map((s) => (
          <div className="cr-lastnight__item" key={s.id}>
            <strong>{s.name}</strong>
            <span className="cr-lastnight__sep">·</span>
            <span className="cr-lastnight__dorm">{s.dorm}</span>
            <span className="cr-lastnight__sep">·</span>
            <span className="cr-lastnight__note">
              {s.location} since {s.since}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Stats strip ─────────────────────────────────────────────────

function StatsStrip({
  active,
  onSelect,
  counts,
  byDormLabel,
  hcMode,
}: {
  active: TabKey;
  onSelect: (k: TabKey) => void;
  // null = not known yet (the Warnings tab owns its own fetch and only
  // reports once mounted). Rendered as — rather than a misleading 00.
  counts: Record<TabKey, number | null>;
  byDormLabel: string;
  hcMode: HCMode;
}) {
  return (
    <div className="cr-stats" role="tablist">
      {TABS.map((t) => {
        const n = counts[t.key];
        const sev = severity(n ?? 0);
        const isActive = active === t.key;
        const sub =
          t.key === "byDorm" && byDormLabel
            ? byDormLabel
            : t.key === "hc" && hcMode === "evening"
              ? "was in HC today"
              : t.sub;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={`cr-stat cr-stat--${sev}${isActive ? " is-active" : ""}`}
            onClick={() => onSelect(t.key)}
          >
            <span className="cr-stat__pip" />
            <div className="cr-stat__body">
              <div className="cr-stat__label">
                {t.label} {t.titleEm}
              </div>
              <div className="cr-stat__sub">{sub}</div>
            </div>
            <div className="cr-stat__num">
              {n === null ? "—" : String(n).padStart(2, "0")}
            </div>
          </button>
        );
      })}
    </div>
  );
}

// ─── Roster shell ────────────────────────────────────────────────

function RosterShell({
  active,
  query,
  setQuery,
  count,
  filterRow,
  toolbarExtras,
  children,
}: {
  active: TabKey;
  query: string;
  setQuery: (s: string) => void;
  count: number;
  filterRow?: ReactNode;
  toolbarExtras?: ReactNode;
  children: ReactNode;
}) {
  const tab = TABS.find((t) => t.key === active)!;
  return (
    <div className="cr-roster">
      <div className="cr-roster__head">
        <div className="cr-roster__title-row">
          <h2 className="cr-roster__title">
            {tab.label} <em>{tab.titleEm}</em>
          </h2>
          <span className="cr-roster__count">
            {String(count).padStart(2, "0")} {tab.unit}
          </span>
        </div>
        <div className="cr-roster__filters">
          <div className="cr-search">
            <Icon name="search" size={13} />
            <input
              type="text"
              placeholder={tab.searchPlaceholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {toolbarExtras}
        </div>
        {filterRow}
      </div>
      <div className="cr-roster__body">{children}</div>
    </div>
  );
}

// ─── HC tab ──────────────────────────────────────────────────────

function hcTagInfo(s: HCStudent): {
  label: string;
  cls: "in" | "out" | "rest" | "overnight" | "rested";
} {
  if (s.offCampusNow) return { label: "Now off campus", cls: "overnight" };
  if (s.status === "was-in") {
    return {
      label: s.isRestInRoom ? "Rested today" : "Was in HC",
      cls: "rested",
    };
  }
  if (s.status === "discharged") {
    return { label: `Out ${formatTime(s.checkOutISO ?? new Date().toISOString())}`, cls: "out" };
  }
  if (s.isRestInRoom) return { label: "Rest pass", cls: "rest" };
  if (s.durationMinutes >= 720) return { label: "Overnight", cls: "overnight" };
  return { label: "In HC", cls: "in" };
}

function hcDetail(s: HCStudent): string {
  const base =
    s.isRestInRoom && s.roomNumber ? `Rest · Rm ${s.roomNumber}` : s.reason;
  if (s.offCampusNow) {
    const day = formatDuration(s.schoolDayMinutes ?? 0);
    return `In HC ${day} today · signed out to ${s.offCampusNow}`;
  }
  if (s.status !== "was-in") return base;
  const place = s.isRestInRoom
    ? s.roomNumber
      ? `Rest · Rm ${s.roomNumber}`
      : "Rest pass"
    : s.location || "Health Center";
  const day = formatDuration(s.schoolDayMinutes ?? 0);
  const out = s.checkOutISO ? ` · out ${formatTime(s.checkOutISO)}` : "";
  return `${place} · ${day} in school day${out}`;
}

function hcStatusRank(s: HCStudent): number {
  // "In HC today, off campus now" is the one duty staff should see first.
  if (s.offCampusNow) return -1;
  return s.status === "in" ? 0 : s.status === "was-in" ? 1 : 2;
}

function HCRow({
  s,
  onClick,
}: {
  s: HCStudent;
  onClick: (s: HCStudent) => void;
}) {
  const tag = hcTagInfo(s);
  const detail = hcDetail(s);
  return (
    <button type="button" className="cr-row" onClick={() => onClick(s)}>
      <div
        className="cr-row__photo"
        style={{ background: photoGradient(s.name) }}
        aria-hidden
      >
        {s.initials}
      </div>
      <div className="cr-row__name">
        <span className="cr-row__name-main">{s.name}</span>
        <span className="cr-row__name-sub">{s.dorm}</span>
      </div>
      <div className="cr-row__cell">{detail}</div>
      <div className="cr-row__time">
        {formatCheckIn(s.checkInISO)} · {formatDuration(s.durationMinutes)}
      </div>
      <span className={`cr-card__tag cr-card__tag--${tag.cls}`}>
        {tag.label}
      </span>
    </button>
  );
}

function HCCard({
  s,
  onClick,
}: {
  s: HCStudent;
  onClick: (s: HCStudent) => void;
}) {
  const tag = hcTagInfo(s);
  const detail = hcDetail(s);
  return (
    <button
      type="button"
      className={`cr-card cr-card--${tag.cls}`}
      title={`${s.name} · ${s.dorm}`}
      onClick={() => onClick(s)}
    >
      <div
        className="cr-card__photo"
        style={{ background: photoGradient(s.name) }}
        aria-hidden
      >
        {s.initials}
      </div>
      <span className="cr-card__pip" aria-hidden />
      <div className="cr-card__body">
        <div className="cr-card__name">{s.name}</div>
        <div className="cr-card__meta">
          {formatCheckIn(s.checkInISO)} · {formatDuration(s.durationMinutes)}
        </div>
        <div className="cr-card__detail">{detail}</div>
        <span className={`cr-card__tag cr-card__tag--${tag.cls}`}>
          {tag.label}
        </span>
      </div>
    </button>
  );
}

function hcGroupCount(list: HCStudent[], mode: HCMode): string {
  const inNow = list.filter((s) => s.status === "in").length;
  const off = list.filter((s) => s.offCampusNow).length;
  const offText = off > 0 ? ` · ${off} off campus now` : "";
  if (mode !== "evening") return `${list.length} · ${inNow} in now${offText}`;
  const wasIn = list.filter((s) => s.status === "was-in").length;
  return `${list.length} · ${wasIn} was in today · ${inNow} in now${offText}`;
}

function HCTab({
  students,
  onCardClick,
  view,
  mode,
}: {
  students: HCStudent[];
  onCardClick: (s: HCStudent) => void;
  view: "grid" | "list";
  mode: HCMode;
}) {
  const grouped = useMemo(() => {
    const m = new Map<string, HCStudent[]>();
    for (const s of students) {
      const key = s.isRestInRoom ? "Rest in Room" : s.location || "—";
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(s);
    }
    for (const list of m.values()) {
      list.sort((a, b) => {
        const rank = hcStatusRank(a) - hcStatusRank(b);
        if (rank !== 0) return rank;
        return a.checkInISO.localeCompare(b.checkInISO);
      });
    }
    return m;
  }, [students]);

  const groupKeys = useMemo(
    () =>
      Array.from(grouped.keys()).sort((a, b) => {
        if (a === "Rest in Room") return 1;
        if (b === "Rest in Room") return -1;
        return a.localeCompare(b);
      }),
    [grouped],
  );

  if (students.length === 0) {
    return <div className="cr-empty">No HC students match.</div>;
  }

  return (
    <div className="cr-groups-cols">
      {groupKeys.map((key) => {
        const list = grouped.get(key) ?? [];
        return (
          <div key={key} className="cr-dorm-group">
            <div className="cr-dorm-group__head">
              <h3 className="cr-dorm-group__title">{key}</h3>
              <span className="cr-dorm-group__count">
                {hcGroupCount(list, mode)}
              </span>
            </div>
            {view === "list" ? (
              <div className="cr-rows">
                {list.map((s) => (
                  <HCRow key={s.id} s={s} onClick={onCardClick} />
                ))}
              </div>
            ) : (
              <div className="cr-grid">
                {list.map((s) => (
                  <HCCard key={s.id} s={s} onClick={onCardClick} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Infractions tab (category-grouped, dorm-chip filtered) ──────

function ServeCard({
  entry,
  onClick,
}: {
  entry: PastoralEntry;
  onClick: (e: PastoralEntry) => void;
}) {
  return (
    <button
      type="button"
      className={`cr-serve-card${
        entry.expiringSoon ? " cr-serve-card--expiring" : ""
      }`}
      title={`${entry.studentName} · ${entry.category}`}
      onClick={() => onClick(entry)}
    >
      <div
        className="cr-serve-card__photo"
        style={{ background: photoGradient(entry.studentName) }}
        aria-hidden
      >
        {entry.studentInitials}
      </div>
      <div className="cr-serve-card__body">
        <div className="cr-serve-card__name">{entry.studentName}</div>
        <div className="cr-serve-card__sub">
          {entry.dorm} · {formatDate(entry.date)}
        </div>
        {entry.description && (
          <div className="cr-serve-card__desc">{entry.description}</div>
        )}
        <div className="cr-serve-card__by">By {entry.createdBy}</div>
        {entry.expiringSoon && entry.watchlistExpiry && (
          <span className="cr-serve-card__expiring">
            Unserved · {formatExpiresIn(entry.watchlistExpiry)}
          </span>
        )}
      </div>
    </button>
  );
}

function DormChips({
  dorms,
  active,
  onSelect,
  hideAll = false,
  label = "Dorm",
}: {
  dorms: string[];
  active: string;
  onSelect: (dorm: string) => void;
  hideAll?: boolean;
  label?: string;
}) {
  if (dorms.length === 0) return null;
  return (
    <div className="cr-dorm-chips">
      <span className="cr-dorm-chips__label">{label}</span>
      {!hideAll && (
        <button
          type="button"
          className={`cr-dorm-chip${active === "all" ? " is-on" : ""}`}
          onClick={() => onSelect("all")}
        >
          All
        </button>
      )}
      {dorms.map((d) => (
        <button
          key={d}
          type="button"
          className={`cr-dorm-chip${active === d ? " is-on" : ""}`}
          onClick={() => onSelect(d)}
        >
          {d}
        </button>
      ))}
    </div>
  );
}

function MultiDormChips({
  dorms,
  selected,
  onToggle,
  onClear,
  label = "Pick dorms",
}: {
  dorms: string[];
  selected: ReadonlySet<string>;
  onToggle: (dorm: string) => void;
  onClear: () => void;
  label?: string;
}) {
  if (dorms.length === 0) return null;
  const allOn = selected.size === 0;
  return (
    <div className="cr-dorm-chips">
      <span className="cr-dorm-chips__label">{label}</span>
      <button
        type="button"
        className={`cr-dorm-chip${allOn ? " is-on" : ""}`}
        onClick={onClear}
        aria-pressed={allOn}
      >
        All
      </button>
      {dorms.map((d) => {
        const on = selected.has(d);
        return (
          <button
            key={d}
            type="button"
            className={`cr-dorm-chip${on ? " is-on" : ""}`}
            onClick={() => onToggle(d)}
            aria-pressed={on}
          >
            {d}
          </button>
        );
      })}
    </div>
  );
}

// Watchlist flags about to lapse unserved go first, soonest expiry first.
function byExpiryThenDate(a: PastoralEntry, b: PastoralEntry): number {
  const ax = a.expiringSoon ? 0 : 1;
  const bx = b.expiringSoon ? 0 : 1;
  if (ax !== bx) return ax - bx;
  if (a.expiringSoon && b.expiringSoon) {
    return (a.watchlistExpiry ?? "").localeCompare(b.watchlistExpiry ?? "");
  }
  return a.date < b.date ? 1 : -1;
}

function expiringSuffix(list: PastoralEntry[]): string {
  const n = list.filter((e) => e.expiringSoon).length;
  return n > 0 ? ` · ${n} expiring unserved` : "";
}

function InfractionsTab({
  records,
  categories,
  emptyMessage,
  onCardClick,
}: {
  records: PastoralEntry[];
  categories: string[];
  emptyMessage: string;
  onCardClick: (e: PastoralEntry) => void;
}) {
  const grouped = useMemo(() => {
    const m = new Map<string, PastoralEntry[]>();
    for (const cat of categories) m.set(cat, []);
    for (const r of records) {
      const matchKey = categories.find(
        (c) => c.trim().toLowerCase() === r.category.trim().toLowerCase(),
      );
      if (!matchKey) continue;
      m.get(matchKey)!.push(r);
    }
    for (const list of m.values()) list.sort(byExpiryThenDate);
    return m;
  }, [records, categories]);

  if (records.length === 0) {
    return <div className="cr-empty">{emptyMessage}</div>;
  }

  return (
    <div className="cr-serve cr-groups-cols">
      {categories.map((cat) => {
        const list = grouped.get(cat) ?? [];
        if (list.length === 0) return null;
        return (
          <div key={cat} className="cr-serve__group">
            <div className="cr-serve__group-head">
              <h3 className="cr-serve__group-title">{cat}</h3>
              <span className="cr-serve__group-count">
                {list.length} {list.length === 1 ? "entry" : "entries"}
                {expiringSuffix(list)}
              </span>
            </div>
            <div className="cr-serve__group-body">
              {list.map((e) => (
                <ServeCard key={e.id} entry={e} onClick={onCardClick} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function uniqueDorms(records: PastoralEntry[]): string[] {
  const set = new Set<string>();
  for (const r of records) if (r.dorm) set.add(r.dorm);
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

function filterInfractions(
  records: PastoralEntry[],
  query: string,
  dorm: string,
): PastoralEntry[] {
  let out = records;
  if (dorm !== "all") out = out.filter((r) => r.dorm === dorm);
  const q = query.trim().toLowerCase();
  if (q) {
    out = out.filter((r) =>
      [r.studentName, r.dorm, r.category, r.description, r.createdBy]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }
  return out;
}

function filterInfractionsByDorms(
  records: PastoralEntry[],
  query: string,
  dorms: ReadonlySet<string>,
): PastoralEntry[] {
  let out = records;
  if (dorms.size > 0) out = out.filter((r) => r.dorm && dorms.has(r.dorm));
  const q = query.trim().toLowerCase();
  if (q) {
    out = out.filter((r) =>
      [r.studentName, r.dorm, r.category, r.description, r.createdBy]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }
  return out;
}

// ─── By Dorm tab ─────────────────────────────────────────────────

function ByDormTab({
  dormsLabel,
  hasSelection,
  hcStudents,
  hcMode,
  todayRecords,
  weekendRecords,
  onHcClick,
  onInfClick,
}: {
  dormsLabel: string;
  hasSelection: boolean;
  hcStudents: HCStudent[];
  hcMode: HCMode;
  todayRecords: PastoralEntry[];
  weekendRecords: PastoralEntry[];
  onHcClick: (s: HCStudent) => void;
  onInfClick: (e: PastoralEntry) => void;
}) {
  if (!hasSelection) {
    return <div className="cr-empty">Pick a dorm above to view its roster.</div>;
  }
  const total = hcStudents.length + todayRecords.length + weekendRecords.length;
  if (total === 0) {
    return <div className="cr-empty">Nothing flagged for {dormsLabel}.</div>;
  }
  hcStudents = [...hcStudents].sort(
    (a, b) => hcStatusRank(a) - hcStatusRank(b),
  );
  todayRecords = [...todayRecords].sort(byExpiryThenDate);
  weekendRecords = [...weekendRecords].sort(byExpiryThenDate);

  return (
    <div className="cr-groups-cols">
      <div className="cr-dorm-group">
        <div className="cr-dorm-group__head">
          <h3 className="cr-dorm-group__title">Health Center</h3>
          <span className="cr-dorm-group__count">
            {hcGroupCount(hcStudents, hcMode)}
          </span>
        </div>
        {hcStudents.length === 0 ? (
          <div className="cr-empty">None</div>
        ) : (
          <div className="cr-grid">
            {hcStudents.map((s) => (
              <HCCard key={s.id} s={s} onClick={onHcClick} />
            ))}
          </div>
        )}
      </div>

      <div className="cr-dorm-group">
        <div className="cr-dorm-group__head">
          <h3 className="cr-dorm-group__title">Today's Infractions</h3>
          <span className="cr-dorm-group__count">
            {todayRecords.length}{" "}
            {todayRecords.length === 1 ? "entry" : "entries"}
          </span>
        </div>
        {todayRecords.length === 0 ? (
          <div className="cr-empty">None</div>
        ) : (
          <div className="cr-serve__group-body">
            {todayRecords.map((e) => (
              <ServeCard key={e.id} entry={e} onClick={onInfClick} />
            ))}
          </div>
        )}
      </div>

      <div className="cr-dorm-group">
        <div className="cr-dorm-group__head">
          <h3 className="cr-dorm-group__title">Weekend Infractions</h3>
          <span className="cr-dorm-group__count">
            {weekendRecords.length}{" "}
            {weekendRecords.length === 1 ? "entry" : "entries"}
          </span>
        </div>
        {weekendRecords.length === 0 ? (
          <div className="cr-empty">None</div>
        ) : (
          <div className="cr-serve__group-body">
            {weekendRecords.map((e) => (
              <ServeCard key={e.id} entry={e} onClick={onInfClick} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Detail drawer ───────────────────────────────────────────────

function Drawer({
  state,
  onClose,
}: {
  state: DrawerState;
  onClose: () => void;
}) {
  if (!state) return null;

  let initials: string;
  let name: string;
  let metaLine: string;
  let fields: Array<[string, string]>;
  let hueSeed: string;

  if (state.kind === "hc") {
    const s = state.item;
    initials = s.initials;
    name = s.name;
    hueSeed = s.name;
    metaLine = `${s.dorm}${s.roomNumber ? ` · Rm ${s.roomNumber}` : ""}`;
    const tag = hcTagInfo(s);
    fields = [
      ["Dorm", s.dorm || "—"],
      ["Room", s.roomNumber ?? "—"],
      ["Location", s.location || "—"],
      ["Reason", s.reason || "—"],
      ["Checked in", formatCheckIn(s.checkInISO)],
      ["Duration", formatDuration(s.durationMinutes)],
      ["Status", tag.label],
    ];
    if (s.status !== "in" && s.checkOutISO) {
      fields.splice(5, 0, ["Checked out", formatCheckIn(s.checkOutISO)]);
    }
    if (s.offCampusNow) fields.push(["Signed out to", s.offCampusNow]);
    if ((s.schoolDayMinutes ?? 0) > 0) {
      fields.push([
        "During school day (08:00–16:30)",
        formatDuration(s.schoolDayMinutes ?? 0),
      ]);
    }
  } else {
    const e = state.item;
    initials = e.studentInitials;
    name = e.studentName;
    hueSeed = e.studentName;
    metaLine = `${e.category} · ${e.dorm}`;
    fields = [
      ["Category", e.category],
      ["Dorm", e.dorm || "—"],
      ["Date", formatDateTime(e.date)],
      ["Description", e.description || "—"],
      ["Created by", e.createdBy || "—"],
    ];
    if (e.watchlistExpiry) {
      fields.push([
        "Watchlist expires",
        `${formatDateTime(e.watchlistExpiry)}${
          e.expiringSoon ? ` (${formatExpiresIn(e.watchlistExpiry)})` : ""
        }`,
      ]);
    }
  }

  return (
    <>
      <div className="cr-drawer-backdrop" onClick={onClose} />
      <aside className="cr-drawer" role="dialog" aria-label={name}>
        <div className="cr-drawer__head">
          <div
            className="cr-drawer__photo"
            style={{ background: photoGradient(hueSeed) }}
            aria-hidden
          >
            {initials}
          </div>
          <div>
            <h2 className="cr-drawer__name">{name}</h2>
            <div className="cr-drawer__meta">{metaLine}</div>
          </div>
          <button
            type="button"
            className="cr-drawer__close"
            onClick={onClose}
            aria-label="Close detail"
          >
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="cr-drawer__body">
          {fields.map(([k, v]) => (
            <div key={k} className="cr-drawer__field">
              <div className="cr-drawer__field-label">{k}</div>
              <div className="cr-drawer__field-value">{v}</div>
            </div>
          ))}
        </div>
        <div className="cr-drawer__actions">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </aside>
    </>
  );
}

// ─── Main component ──────────────────────────────────────────────

export function LiveClient(props: Props) {
  const [active, setActive] = useState<TabKey>("byDorm");
  // Owned by WarningsTab (it holds its own week/dorm state and SWR);
  // lifted here so the stats strip and roster header can show the count.
  const [warningsCount, setWarningsCount] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [todayDorm, setTodayDorm] = useState("all");
  const [weekendDorm, setWeekendDorm] = useState("all");
  const [byDormSet, setByDormSet] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [hcView, setHcView] = useState<"grid" | "list">("grid");
  const [drawer, setDrawer] = useState<DrawerState>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const stored = window.localStorage.getItem("live.hcView");
    if (stored === "list" || stored === "grid") setHcView(stored);
    const storedDorm = window.localStorage.getItem("live.byDorm");
    if (!storedDorm) return;
    try {
      const parsed = JSON.parse(storedDorm);
      if (Array.isArray(parsed)) {
        setByDormSet(new Set(parsed.filter((v) => typeof v === "string")));
      } else if (typeof parsed === "string" && parsed) {
        setByDormSet(new Set([parsed]));
      }
    } catch {
      if (storedDorm) setByDormSet(new Set([storedDorm]));
    }
  }, []);

  const persistByDorm = useCallback((next: ReadonlySet<string>) => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        "live.byDorm",
        JSON.stringify(Array.from(next)),
      );
    }
  }, []);

  const toggleByDorm = useCallback(
    (dorm: string) => {
      setByDormSet((prev) => {
        const next = new Set(prev);
        if (next.has(dorm)) next.delete(dorm);
        else next.add(dorm);
        persistByDorm(next);
        return next;
      });
    },
    [persistByDorm],
  );

  const clearByDorm = useCallback(() => {
    setByDormSet(() => {
      const next = new Set<string>();
      persistByDorm(next);
      return next;
    });
  }, [persistByDorm]);

  const updateHcView = useCallback((next: "grid" | "list") => {
    setHcView(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("live.hcView", next);
    }
  }, []);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState<string>(() =>
    formatTime(new Date().toISOString()),
  );

  const hc = useSWR<{ students: HCStudent[]; mode?: HCMode }>(
    "/api/orah/health-center-live",
    fetcher,
    { refreshInterval: REFRESH_MS },
  );

  const offCampus = useSWR<OffCampusResponse>(
    "/api/orah/off-campus",
    fetcher,
    { refreshInterval: REFRESH_MS * 2 },
  );

  const todayUrl = useMemo(() => {
    const params = new URLSearchParams({
      categories: props.todayCategories.join(","),
      watchlist: "1",
      limit: "200",
    });
    return `/api/orah/pastoral-by-category?${params.toString()}`;
  }, [props.todayCategories]);

  const todayInfractions = useSWR<{ records: PastoralEntry[] }>(
    props.todayCategories.length > 0 ? todayUrl : null,
    fetcher,
    { refreshInterval: REFRESH_MS },
  );

  const weekendUrl = useMemo(() => {
    const params = new URLSearchParams({
      categories: props.weekendCategories.join(","),
      watchlist: "1",
      limit: "200",
    });
    return `/api/orah/pastoral-by-category?${params.toString()}`;
  }, [props.weekendCategories]);

  const weekendInfractions = useSWR<{ records: PastoralEntry[] }>(
    props.weekendCategories.length > 0 ? weekendUrl : null,
    fetcher,
    { refreshInterval: REFRESH_MS },
  );

  const dormNotes = useSWR<DormNotesResponse>(
    "/api/orah/dorm-notes",
    fetcher,
    { refreshInterval: REFRESH_MS },
  );

  useEffect(() => {
    const id = setInterval(
      () => setNow(formatTime(new Date().toISOString())),
      30_000,
    );
    return () => clearInterval(id);
  }, []);

  // Reset search when switching tabs.
  useEffect(() => {
    setQuery("");
  }, [active]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      hc.mutate(),
      todayInfractions.mutate(),
      weekendInfractions.mutate(),
      dormNotes.mutate(),
      offCampus.mutate(),
    ]);
    setRefreshing(false);
    setToast("Refreshed");
    window.setTimeout(() => setToast(null), 2000);
  }, [hc, todayInfractions, weekendInfractions, dormNotes, offCampus]);

  const allStudents = hc.data?.students ?? [];
  const hcMode: HCMode = hc.data?.mode === "evening" ? "evening" : "live";
  const hcInNow = allStudents.filter((s) => s.status === "in").length;
  // Evening: everyone who was in HC during the school day, plus anyone
  // there right now.
  const hcWasInToday = allStudents.filter(
    (s) => s.status === "in" || s.status === "was-in",
  ).length;

  const filteredStudents = useMemo(() => {
    if (active !== "hc" || !query.trim()) return allStudents;
    const q = query.toLowerCase();
    return allStudents.filter((s) =>
      [s.name, s.dorm, s.location, s.reason, s.roomNumber]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [active, allStudents, query]);

  const todayRecords = todayInfractions.data?.records ?? [];
  const todayDorms = useMemo(() => uniqueDorms(todayRecords), [todayRecords]);
  const todayFiltered = useMemo(
    () => filterInfractions(todayRecords, query, todayDorm),
    [todayRecords, query, todayDorm],
  );

  const weekendRecords = weekendInfractions.data?.records ?? [];
  const weekendDorms = useMemo(
    () => uniqueDorms(weekendRecords),
    [weekendRecords],
  );
  const weekendFiltered = useMemo(
    () => filterInfractions(weekendRecords, query, weekendDorm),
    [weekendRecords, query, weekendDorm],
  );

  const allDorms = useMemo(() => {
    const set = new Set<string>();
    for (const s of allStudents) if (s.dorm) set.add(s.dorm);
    for (const r of todayRecords) if (r.dorm) set.add(r.dorm);
    for (const r of weekendRecords) if (r.dorm) set.add(r.dorm);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allStudents, todayRecords, weekendRecords]);

  const effectiveByDormSet = useMemo<ReadonlySet<string>>(() => {
    return resolveDormSelection(byDormSet, allDorms);
  }, [byDormSet, allDorms]);

  const effectiveByDormLabel = useMemo(() => {
    if (byDormSet.size === 0) return "All dorms";
    const arr = Array.from(effectiveByDormSet);
    if (arr.length === 0) return "";
    if (arr.length === 1) return arr[0]!;
    if (arr.length === 2) return arr.join(" + ");
    return `${arr.length} dorms`;
  }, [effectiveByDormSet, byDormSet]);

  const byDormStudents = useMemo(() => {
    if (effectiveByDormSet.size === 0) return [];
    let list = allStudents.filter(
      (s) => s.dorm && effectiveByDormSet.has(s.dorm),
    );
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter((s) =>
        [s.name, s.dorm, s.location, s.reason, s.roomNumber]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q)),
      );
    }
    return list;
  }, [allStudents, effectiveByDormSet, query]);

  const byDormToday = useMemo(
    () => filterInfractionsByDorms(todayRecords, query, effectiveByDormSet),
    [todayRecords, query, effectiveByDormSet],
  );
  const byDormWeekend = useMemo(
    () => filterInfractionsByDorms(weekendRecords, query, effectiveByDormSet),
    [weekendRecords, query, effectiveByDormSet],
  );

  const byDormStatCount =
    byDormStudents.filter(
      (s) =>
        s.status === "in" || (hcMode === "evening" && s.status === "was-in"),
    ).length +
    byDormToday.length +
    byDormWeekend.length;

  const counts: Record<TabKey, number | null> = {
    hc: hcMode === "evening" ? hcWasInToday : hcInNow,
    today: todayRecords.length,
    weekend: weekendRecords.length,
    byDorm: byDormStatCount,
    warnings: warningsCount,
  };

  const rosterCount =
    active === "hc"
      ? filteredStudents.length
      : active === "today"
        ? todayFiltered.length
        : active === "weekend"
          ? weekendFiltered.length
          : active === "warnings"
            ? warningsCount ?? 0
            : byDormStudents.length + byDormToday.length + byDormWeekend.length;

  return (
    <div className="cr" data-density="balanced">
      <TopBar
        userName={props.userName}
        refreshing={refreshing}
        onRefresh={handleRefresh}
        asOf={now}
      />
      <LastNightStrip data={dormNotes.data} />
      <OffCampusLateStrip data={offCampus.data} />
      <StatsStrip
        active={active}
        onSelect={setActive}
        counts={counts}
        byDormLabel={effectiveByDormLabel}
        hcMode={hcMode}
      />
      <div className="cr-main">
        <RosterShell
          active={active}
          query={query}
          setQuery={setQuery}
          count={rosterCount}
          toolbarExtras={
            active === "hc" ? (
              <div className="cr-view-toggle" role="tablist" aria-label="View">
                <button
                  type="button"
                  className={hcView === "grid" ? "is-on" : ""}
                  onClick={() => updateHcView("grid")}
                >
                  Grid
                </button>
                <button
                  type="button"
                  className={hcView === "list" ? "is-on" : ""}
                  onClick={() => updateHcView("list")}
                >
                  List
                </button>
              </div>
            ) : null
          }
          filterRow={
            active === "today" ? (
              <DormChips
                dorms={todayDorms}
                active={todayDorm}
                onSelect={setTodayDorm}
              />
            ) : active === "weekend" ? (
              <DormChips
                dorms={weekendDorms}
                active={weekendDorm}
                onSelect={setWeekendDorm}
              />
            ) : active === "byDorm" ? (
              <MultiDormChips
                dorms={allDorms}
                selected={byDormSet}
                onToggle={toggleByDorm}
                onClear={clearByDorm}
                label="Pick dorms"
              />
            ) : null
          }
        >
          {active === "hc" ? (
            !hc.data ? (
              <div className="cr-empty">Loading…</div>
            ) : (
              <HCTab
                students={filteredStudents}
                onCardClick={(s) => setDrawer({ kind: "hc", item: s })}
                view={hcView}
                mode={hcMode}
              />
            )
          ) : active === "today" ? (
            !todayInfractions.data ? (
              <div className="cr-empty">Loading…</div>
            ) : props.todayCategories.length === 0 ? (
              <div className="cr-empty">No categories configured for today.</div>
            ) : (
              <InfractionsTab
                records={todayFiltered}
                categories={props.todayCategories}
                emptyMessage="No outstanding infractions to serve today."
                onCardClick={(e) => setDrawer({ kind: "infraction", item: e })}
              />
            )
          ) : active === "weekend" ? (
            !weekendInfractions.data ? (
              <div className="cr-empty">Loading…</div>
            ) : props.weekendCategories.length === 0 ? (
              <div className="cr-empty">No weekend categories configured.</div>
            ) : (
              <InfractionsTab
                records={weekendFiltered}
                categories={props.weekendCategories}
                emptyMessage="No outstanding weekend infractions."
                onCardClick={(e) => setDrawer({ kind: "infraction", item: e })}
              />
            )
          ) : active === "warnings" ? (
            <WarningsTab query={query} onCount={setWarningsCount} />
          ) : !hc.data || !todayInfractions.data || !weekendInfractions.data ? (
            <div className="cr-empty">Loading…</div>
          ) : (
            <ByDormTab
              dormsLabel={effectiveByDormLabel}
              hasSelection={effectiveByDormSet.size > 0}
              hcStudents={byDormStudents}
              hcMode={hcMode}
              todayRecords={byDormToday}
              weekendRecords={byDormWeekend}
              onHcClick={(s) => setDrawer({ kind: "hc", item: s })}
              onInfClick={(e) => setDrawer({ kind: "infraction", item: e })}
            />
          )}
        </RosterShell>
      </div>

      <Drawer state={drawer} onClose={() => setDrawer(null)} />
      <Toast message={toast} />
    </div>
  );
}
