/* The portal's filter language: one type-safe definition per filter owning
   its URL key, editor shape, options, and encoding. Browser-safe so client
   filters and server callers read the same definitions. */

import type { RequestLocation } from "@/domains/practice/request-locations";
import { DAY_MS, MINUTE_MS } from "@/platform/time/practice-clock";
import { practiceInstant } from "@/platform/time/time";
import { addDays, monthDay, practiceDate } from "@/platform/time/week-calendar";

import { REQUEST_STATUSES } from "./workflow";
import type { RequestStatus } from "./workflow";

export type FilterKey = "status" | "location" | "received" | "search";

interface FilterOption {
  readonly value: string;
  readonly label: string;
  /** The parent option this one sits under, when the dimension is a tree. */
  readonly group?: string;
}

interface FilterGroup {
  readonly value: string;
  readonly label: string;
  readonly subsets: readonly { readonly label: string; readonly values: readonly string[] }[];
}

/** An inclusive epoch-ms range. Travels raw in the URL; renders practice-local. */
interface DateRange {
  readonly from: number;
  readonly to: number;
}

interface FilterParamBase<Value> {
  readonly key: FilterKey;
  readonly label: string;
  readonly encode: (value: Value) => string;
  readonly decode: (raw: string) => Value | null;
}

export interface MultiSelectFilterParam extends FilterParamBase<readonly string[]> {
  readonly type: "multi-select";
  readonly anyLabel: string;
  readonly options: readonly FilterOption[];
  readonly groups: readonly FilterGroup[];
  readonly defaultRaw?: string;
}

export interface DateFilterParam extends FilterParamBase<DateRange> {
  readonly type: "date";
  readonly anyLabel: string;
}

export interface TextFilterParam extends FilterParamBase<string> {
  readonly type: "text";
  readonly placeholder: string;
  readonly hint: string;
}

export type FilterParam = MultiSelectFilterParam | DateFilterParam | TextFilterParam;

/** One active filter as the URL carries it: param order is pill order. */
export interface ActiveFilter {
  readonly key: FilterKey;
  readonly raw: string;
}

/* ---- Status & follow-up standing ---- */

const FOLLOW_UP_VALUES = ["overdue", "due_today", "needs_date", "upcoming"] as const;
export type FollowUpValue = (typeof FOLLOW_UP_VALUES)[number];

const FOLLOW_UP_WORDS = {
  overdue: "Overdue",
  due_today: "Due today",
  needs_date: "Needs a date",
  upcoming: "Upcoming",
} as const satisfies Record<FollowUpValue, string>;

export const STATUS_WORDS = {
  new: "New",
  contacted: "Call again",
  scheduled: "Scheduled",
  closed: "Closed",
} as const satisfies Record<RequestStatus, string>;

export type StatusLeaf = Exclude<RequestStatus, "contacted"> | FollowUpValue;

const CALL_AGAIN_DUE: readonly FollowUpValue[] = ["overdue", "due_today", "needs_date"];

const STATUS_OPTIONS: readonly FilterOption[] = REQUEST_STATUSES.flatMap<FilterOption>((status) =>
  status === "contacted"
    ? FOLLOW_UP_VALUES.map((value) => ({
        value,
        label: FOLLOW_UP_WORDS[value],
        group: "contacted",
      }))
    : [{ value: status, label: STATUS_WORDS[status] }],
);

const CALL_AGAIN_GROUP = {
  value: "contacted",
  label: STATUS_WORDS.contacted,
  subsets: [{ label: `${STATUS_WORDS.contacted} · due`, values: CALL_AGAIN_DUE }],
} as const;

/** The leaf a line counts as: its status, or a Call again row's standing. */
export function statusLeaf(status: RequestStatus, followUp: FollowUpValue | null): StatusLeaf {
  return status === "contacted" ? (followUp ?? "upcoming") : status;
}

const statusFilter: MultiSelectFilterParam = {
  key: "status",
  label: "Status",
  type: "multi-select",
  anyLabel: "Any status",
  options: STATUS_OPTIONS,
  groups: [CALL_AGAIN_GROUP],
  defaultRaw: ["new", ...CALL_AGAIN_DUE].join(","),
  encode: (value) => {
    const chosen = new Set(value);
    const whole = FOLLOW_UP_VALUES.every((leaf) => chosen.has(leaf));
    return STATUS_OPTIONS.flatMap((option) => {
      if (!chosen.has(option.value)) return [];
      if (!whole || option.group === undefined) return [option.value];
      return option.value === FOLLOW_UP_VALUES[0] ? [CALL_AGAIN_GROUP.value] : [];
    }).join(",");
  },
  decode: (raw) => {
    const chosen = new Set(
      raw
        .split(",")
        .flatMap((value) =>
          value === CALL_AGAIN_GROUP.value
            ? [...FOLLOW_UP_VALUES]
            : STATUS_OPTIONS.some((option) => option.value === value)
              ? [value]
              : [],
        ),
    );
    const values = STATUS_OPTIONS.flatMap((option) =>
      chosen.has(option.value) ? [option.value] : [],
    );
    return values.length > 0 ? values : null;
  },
};

/* ---- Location ---- */

const LOCATION_OPTIONS: readonly { value: RequestLocation; label: string }[] = [
  { value: "tampa", label: "Tampa" },
  { value: "lutz", label: "Lutz" },
  { value: "any", label: "Either office" },
];

const locationFilter: MultiSelectFilterParam = {
  key: "location",
  label: "Location",
  type: "multi-select",
  anyLabel: "Any location",
  options: LOCATION_OPTIONS,
  groups: [],
  encode: (value) => value.join(","),
  decode: (raw) => {
    const values = [
      ...new Set(
        raw.split(",").filter((value) => LOCATION_OPTIONS.some((option) => option.value === value)),
      ),
    ];
    return values.length > 0 ? values : null;
  },
};

/* ---- Received date ---- */

/** Start of a practice-local day (YYYY-MM-DD) in epoch ms, or null if invalid. */
export function nyStartOfDayMs(day: string): number | null {
  return practiceInstant(day, "00:00")?.getTime() ?? null;
}

/** End of a practice-local day: the last millisecond before the next midnight. */
export function nyEndOfDayMs(day: string): number | null {
  const start = nyStartOfDayMs(day);
  if (start === null) return null;
  const nextStart = nyStartOfDayMs(addDays(day, 1));
  return nextStart === null ? start + DAY_MS - 1 : nextStart - 1;
}

interface DatePreset {
  readonly id: "today" | "last7" | "last30" | "month";
  readonly label: string;
  readonly range: DateRange;
}

function minuteNow(nowMs: number): number {
  return Math.floor(nowMs / MINUTE_MS) * MINUTE_MS;
}

export function datePresets(nowMs: number): readonly DatePreset[] {
  const now = minuteNow(nowMs);
  const day = practiceDate(now);
  const startToday = nyStartOfDayMs(day) ?? now - DAY_MS;
  const startMonth = nyStartOfDayMs(`${day.slice(0, 8)}01`) ?? startToday;
  return [
    { id: "today", label: "Today", range: { from: startToday, to: now } },
    { id: "last7", label: "Last 7 days", range: { from: now - 7 * DAY_MS, to: now } },
    { id: "last30", label: "Last 30 days", range: { from: now - 30 * DAY_MS, to: now } },
    { id: "month", label: "This month", range: { from: startMonth, to: now } },
  ];
}

export function matchesPreset(
  preset: Readonly<DatePreset>,
  value: Readonly<DateRange>,
  nowMs: number,
): boolean {
  if (preset.range.from === value.from && preset.range.to === value.to) return true;
  if (Math.abs(minuteNow(nowMs) - value.to) >= 15 * MINUTE_MS) return false;
  if (preset.id === "today" || preset.id === "month") return preset.range.from === value.from;
  return Math.abs(preset.range.to - preset.range.from - (value.to - value.from)) < MINUTE_MS;
}

/** "Aug 23" for a practice-local day string (YYYY-MM-DD); malformed days echo back. */
export function dayLabel(day: string): string {
  const ms = nyStartOfDayMs(day);
  return ms === null ? day : monthDay(ms);
}

const receivedFilter: DateFilterParam = {
  key: "received",
  label: "Received",
  type: "date",
  anyLabel: "Any date",
  encode: (value) => `${value.from}-${value.to}`,
  decode: (raw) => {
    const match = /^(\d+)-(\d+)$/.exec(raw);
    if (match === null) return null;
    const from = Number(match[1]);
    const to = Number(match[2]);
    return Number.isFinite(from) && Number.isFinite(to) && from <= to ? { from, to } : null;
  },
};

/* ---- Text search ---- */

const SEARCH_MAX_LENGTH = 100;
const CONTROL_CHARS = /\p{Cc}/gu;

const searchFilter: TextFilterParam = {
  key: "search",
  label: "Search",
  type: "text",
  placeholder: "Name or phone…",
  hint: "Matches name or phone. Applies as you type.",
  encode: (value) => value,
  decode: (raw) => {
    const value = raw
      .replaceAll(CONTROL_CHARS, "")
      .replaceAll(/\s+/gu, " ")
      .trim()
      .slice(0, SEARCH_MAX_LENGTH);
    return value === "" ? null : value;
  },
};

/* ---- Registry, URL contract, pills, and labels ---- */

/** The portal home bar, in Add-Filter menu order. */
export const HOME_FILTERS: readonly FilterParam[] = [
  statusFilter,
  locationFilter,
  receivedFilter,
  searchFilter,
];

export function filterByKey(key: FilterKey): FilterParam {
  const hit = HOME_FILTERS.find((def) => def.key === key);
  if (hit === undefined) throw new Error(`Unknown filter key: ${key}`);
  return hit;
}

function isFilterKey(value: string): value is FilterKey {
  return HOME_FILTERS.some((def) => def.key === value);
}

const ANY_VALUE = "any";

function hasDefault(def: FilterParam): def is FilterParam & { readonly defaultRaw: string } {
  return def.type === "multi-select" && def.defaultRaw !== undefined;
}

function canonical(def: FilterParam, raw: string): string | null {
  if (def.type !== "multi-select") return raw;
  const values = def.decode(raw);
  return values === null ? null : def.encode(values);
}

/** Ordered active filters read from a search string. Malformed values drop. */
export function readActiveFilters(search: string): ActiveFilter[] {
  const seen = new Set<FilterKey>();
  const active: ActiveFilter[] = [];
  for (const [key, raw] of new URLSearchParams(search).entries()) {
    if (!isFilterKey(key) || seen.has(key) || raw === "") continue;
    seen.add(key);
    const def = filterByKey(key);
    if (raw === ANY_VALUE && hasDefault(def)) continue;
    if (def.decode(raw) === null) continue;
    active.push({ key, raw });
  }
  const defaults = HOME_FILTERS.filter(hasDefault).flatMap((def) =>
    seen.has(def.key) ? [] : [{ key: def.key, raw: def.defaultRaw }],
  );
  return [...defaults, ...active];
}

/** The next search string: foreign params keep order, ours follow in pill order. */
export function writeActiveFilters(currentSearch: string, active: readonly ActiveFilter[]): string {
  const next = new URLSearchParams();
  for (const [key, raw] of new URLSearchParams(currentSearch).entries()) {
    if (!isFilterKey(key)) next.append(key, raw);
  }
  active.forEach(({ key, raw }, index) => {
    const def = filterByKey(key);
    const leadingDefault = index === 0 && hasDefault(def) && canonical(def, raw) === def.defaultRaw;
    if (!leadingDefault) next.append(key, raw);
  });
  for (const def of HOME_FILTERS.filter(hasDefault)) {
    if (!active.some((entry) => entry.key === def.key)) next.append(def.key, ANY_VALUE);
  }
  return next.toString();
}

/** One dimension's param written into an ordered filter list; null removes it. */
export function withParam(
  active: readonly ActiveFilter[],
  key: FilterKey,
  raw: string | null,
): ActiveFilter[] {
  if (raw === null) return active.filter((entry) => entry.key !== key);
  const index = active.findIndex((entry) => entry.key === key);
  if (index < 0) return [...active, { key, raw }];
  return active.map((entry, at) => (at === index ? { key, raw } : entry));
}

/** True when the bar carries nothing but its defaults: the list as it opens. */
export function isDefaultView(active: readonly ActiveFilter[]): boolean {
  const defaults = HOME_FILTERS.filter(hasDefault);
  return (
    active.length === defaults.length &&
    defaults.every((def) =>
      active.some((entry) => entry.key === def.key && canonical(def, entry.raw) === def.defaultRaw),
    )
  );
}

export interface FilterPill {
  readonly key: FilterKey;
  readonly choice: string;
  readonly raw: string;
}

export function filterPills(active: readonly ActiveFilter[]): FilterPill[] {
  return active.flatMap(({ key, raw }) => {
    const def = filterByKey(key);
    if (def.type !== "multi-select") return [{ key, choice: key, raw }];
    const chosen = new Set(def.decode(raw));
    const choices = new Map<string, string[]>();
    for (const option of def.options) {
      if (!chosen.has(option.value)) continue;
      const choice = option.group ?? option.value;
      choices.set(choice, [...(choices.get(choice) ?? []), option.value]);
    }
    return [...choices].map(([choice, values]) => ({ key, choice, raw: def.encode(values) }));
  });
}

/** A multi-select param with another selection added to it. */
export function unionRaw(def: MultiSelectFilterParam, raw: string | null, added: string): string {
  const values = new Set([
    ...(raw === null ? [] : (def.decode(raw) ?? [])),
    ...(def.decode(added) ?? []),
  ]);
  return def.encode(
    def.options.flatMap((option) => (values.has(option.value) ? [option.value] : [])),
  );
}

/** The dimension's param once one of its pills is gone; null when none remain. */
export function withoutPill(active: readonly ActiveFilter[], pill: FilterPill): string | null {
  const def = filterByKey(pill.key);
  const entry = active.find((candidate) => candidate.key === pill.key);
  if (def.type !== "multi-select" || entry === undefined) return null;
  const removed = new Set(def.decode(pill.raw));
  const rest = (def.decode(entry.raw) ?? []).filter((value) => !removed.has(value));
  return rest.length > 0 ? def.encode(rest) : null;
}

function multiSelectSegments(def: MultiSelectFilterParam, values: readonly string[]): string[] {
  const chosen = new Set(values);
  const segments: string[] = [];
  const spoken = new Set<string>();
  const groups = new Map(def.groups.map((group) => [group.value, group]));
  for (const option of def.options) {
    if (!chosen.has(option.value)) continue;
    const group = option.group === undefined ? undefined : groups.get(option.group);
    if (group === undefined) {
      segments.push(option.label);
      continue;
    }
    if (spoken.has(group.value)) continue;
    const members = def.options.filter((candidate) => candidate.group === group.value);
    const picked = members.filter((member) => chosen.has(member.value));
    const subset = group.subsets.find(
      (candidate) =>
        candidate.values.length === picked.length &&
        picked.every((member) => candidate.values.includes(member.value)),
    );
    if (picked.length === members.length) {
      segments.push(group.label);
      spoken.add(group.value);
    } else if (subset !== undefined) {
      segments.push(subset.label);
      spoken.add(group.value);
    } else {
      segments.push(option.label);
    }
  }
  return segments;
}

/** Decode a raw param into the pill's value label. */
export function filterValueLabel(def: FilterParam, raw: string, nowMs: number): string {
  if (def.type === "multi-select") {
    const values = def.decode(raw);
    if (values === null) return raw;
    const labels = multiSelectSegments(def, values);
    if (labels.length <= 2) return labels.join(" | ");
    const chosen = new Set(values);
    const parents = new Set(
      def.options.flatMap((option) => (chosen.has(option.value) ? [option.group] : [])),
    );
    const [parent] = parents;
    const group = parents.size === 1 ? def.groups.find((g) => g.value === parent) : undefined;
    if (group === undefined) return `${labels.length} selected`;
    const members = def.options.filter((option) => option.group === group.value).length;
    return `${group.label} · ${chosen.size} of ${members}`;
  }
  if (def.type === "date") {
    const value = def.decode(raw);
    if (value === null) return raw;
    const preset = datePresets(nowMs).find((candidate) => matchesPreset(candidate, value, nowMs));
    return preset === undefined ? `${monthDay(value.from)} – ${monthDay(value.to)}` : preset.label;
  }
  return `\u201C${def.decode(raw) ?? raw}\u201D`;
}
