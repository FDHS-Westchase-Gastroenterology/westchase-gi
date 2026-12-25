"use client";

import { useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";

import { ChevronDown, ChevronRight, ListFilter, X } from "@/design/icons";
import { CalendarRange } from "@/design/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/design/ui/popover";
import { POPOVER_SHIFT_ONLY } from "@/design/ui/popover-behavior";
import {
  datePresets,
  dayLabel,
  filterByKey,
  filterPills,
  filterValueLabel,
  HOME_FILTERS,
  matchesPreset,
  nyEndOfDayMs,
  nyStartOfDayMs,
} from "@/domains/requests/contract/filters";
import type {
  ActiveFilter,
  DateFilterParam,
  FilterKey,
  FilterParam,
  FilterPill,
  MultiSelectFilterParam,
  TextFilterParam,
} from "@/domains/requests/contract/filters";
import { suggestionId, suggestionLabel } from "@/domains/requests/contract/home-line";
import type { FilterSuggestion } from "@/domains/requests/contract/home-line";
import { practiceDate } from "@/platform/time/week-calendar";

import { MultiSelectRows, TickRow } from "./filter-options";

import "./request-filters.css";

/* The filter bar (brief §2.2): Add Filter, active pills in URL order, then
   suggestion pills. Every toggle applies instantly except Received's custom
   range, which holds a draft until Apply. */

interface FilterBarProps {
  readonly active: readonly ActiveFilter[];
  readonly suggestions: readonly FilterSuggestion[];
  readonly nowMs: number;
  readonly setParam: (key: FilterKey, raw: string | null) => void;
  readonly onRemove: (pill: FilterPill) => void;
  readonly onActivate: (suggestion: FilterSuggestion) => void;
}

type SetParam = (key: FilterKey, raw: string | null) => void;

/* Park focus on the popover before swapping out a focused button so Base UI
   does not re-home focus after the incoming view's autoFocus. */
function parkFocus(event: MouseEvent<HTMLElement>): void {
  event.currentTarget.closest<HTMLElement>('[data-slot="popover-content"]')?.focus();
}

function EditorPopover({
  ariaLabel,
  children,
}: Readonly<{ ariaLabel: string; children: ReactNode }>) {
  return (
    <PopoverContent
      className="wgi-editor"
      paint="card"
      align="start"
      collisionPadding={8}
      collisionAvoidance={POPOVER_SHIFT_ONLY}
      aria-label={ariaLabel}
    >
      {children}
    </PopoverContent>
  );
}

function EditorInput({
  ariaLabel,
  placeholder,
  value,
  onChange,
}: Readonly<{
  ariaLabel: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}>) {
  return (
    <input
      // react-doctor-disable-next-line react-doctor/no-autofocus -- focus lands in the just-opened popover's input (a user-initiated open), not page-load focus stealing
      autoFocus
      aria-label={ariaLabel}
      className="wgi-editor-input"
      placeholder={placeholder}
      value={value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}

export function FilterBar({
  active,
  suggestions,
  nowMs,
  setParam,
  onRemove,
  onActivate,
}: FilterBarProps) {
  const dimensionRaws = new Map(active.map((entry) => [entry.key, entry.raw]));
  return (
    <div role="toolbar" aria-label="Filters" className="wgi-filter-bar print-hide">
      <AddFilterButton active={active} nowMs={nowMs} setParam={setParam} />
      {filterPills(active).map((pill) => (
        <ActivePill
          key={`${pill.key}:${pill.choice}`}
          pill={pill}
          dimensionRaw={dimensionRaws.get(pill.key) ?? pill.raw}
          nowMs={nowMs}
          setParam={setParam}
          onRemove={() => {
            onRemove(pill);
          }}
        />
      ))}
      {suggestions.map((suggestion) => {
        const def = filterByKey(suggestion.key);
        return (
          <button
            key={suggestionId(suggestion)}
            type="button"
            className="wgi-sug"
            aria-label={suggestionLabel(suggestion, nowMs)}
            onClick={() => {
              onActivate(suggestion);
            }}
          >
            <span className="wgi-pill-key">{def.label}</span>
            <span className="wgi-pill-value">{filterValueLabel(def, suggestion.raw, nowMs)}</span>
            {suggestion.count === undefined ? null : (
              <span className="wgi-sug-count">{suggestion.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function AddFilterButton({
  active,
  nowMs,
  setParam,
}: Readonly<{ active: readonly ActiveFilter[]; nowMs: number; setParam: SetParam }>) {
  const [open, setOpen] = useState(false);
  const [viewKey, setViewKey] = useState<FilterKey | null>(null);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const categories = HOME_FILTERS.filter((def) => def.label.toLowerCase().includes(q));
  const viewDef = viewKey === null ? null : filterByKey(viewKey);
  const viewRaw =
    viewKey === null ? null : (active.find((entry) => entry.key === viewKey)?.raw ?? null);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setViewKey(null);
          setQuery("");
        }
      }}
    >
      <PopoverTrigger render={<button type="button" className="wgi-add-filter" />}>
        <ListFilter width={15} height={15} />
        Add filter
      </PopoverTrigger>
      <EditorPopover ariaLabel="Add filter">
        {viewDef === null ? (
          <>
            <EditorInput
              ariaLabel="Search filters"
              placeholder="Filter by…"
              value={query}
              onChange={setQuery}
            />
            <div className="wgi-editor-body">
              {categories.map((def) => (
                <div key={def.key} className="wgi-editor-opt">
                  <button
                    type="button"
                    className="wgi-editor-row"
                    onClick={(event) => {
                      parkFocus(event);
                      setViewKey(def.key);
                      setQuery("");
                    }}
                  >
                    {def.label}
                    <ChevronRight data-chevron="true" width={14} height={14} />
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <FilterEditor
            key={viewDef.key}
            def={viewDef}
            raw={viewRaw}
            nowMs={nowMs}
            setParam={setParam}
            onBack={() => {
              setViewKey(null);
              setQuery("");
            }}
          />
        )}
      </EditorPopover>
    </Popover>
  );
}

function ActivePill({
  pill,
  dimensionRaw,
  nowMs,
  setParam,
  onRemove,
}: Readonly<{
  pill: FilterPill;
  dimensionRaw: string;
  nowMs: number;
  setParam: SetParam;
  onRemove: () => void;
}>) {
  const def = filterByKey(pill.key);
  const value = filterValueLabel(def, pill.raw, nowMs);
  const [open, setOpen] = useState(false);

  return (
    <span className="wgi-pill" data-pill={pill.key}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<button type="button" className="wgi-pill-label" />}>
          <span className="wgi-pill-key">{def.label}</span>
          <span className="wgi-pill-value">{value}</span>
        </PopoverTrigger>
        <EditorPopover ariaLabel={`Filter by ${def.label}`}>
          <FilterEditor def={def} raw={dimensionRaw} nowMs={nowMs} setParam={setParam} />
        </EditorPopover>
      </Popover>
      <button
        type="button"
        className="wgi-pill-remove"
        aria-label={`Remove ${def.label} ${value} filter`}
        onClick={onRemove}
      >
        <X width={13} height={13} strokeWidth={2.2} />
      </button>
    </span>
  );
}

/* ---- Editors ---- */

function FilterEditor({
  def,
  raw,
  nowMs,
  setParam,
  onBack,
}: Readonly<{
  def: FilterParam;
  raw: string | null;
  nowMs: number;
  setParam: SetParam;
  onBack?: () => void;
}>) {
  if (def.type === "text") {
    return <TextEditor def={def} raw={raw} setParam={setParam} onBack={onBack} />;
  }
  if (def.type === "date") {
    return <DateEditor def={def} raw={raw} nowMs={nowMs} setParam={setParam} onBack={onBack} />;
  }
  return <OptionEditor def={def} raw={raw} setParam={setParam} onBack={onBack} />;
}

function DimButton({
  label,
  onClick,
}: Readonly<{ label: string; onClick: (event: MouseEvent<HTMLElement>) => void }>) {
  return (
    <button type="button" className="wgi-editor-dim" onClick={onClick}>
      {label}
      <ChevronDown width={12} height={12} strokeWidth={2.2} />
    </button>
  );
}

function EditorHead({
  label,
  onBack,
  children,
}: Readonly<{ label: string; onBack: (() => void) | undefined; children: ReactNode }>) {
  if (onBack === undefined) return <>{children}</>;
  return (
    <div className="wgi-editor-head">
      <DimButton label={label} onClick={onBack} />
      {children}
    </div>
  );
}

function OptionSearch({
  label,
  onBack,
  query,
  onQuery,
}: Readonly<{
  label: string;
  onBack: (() => void) | undefined;
  query: string;
  onQuery: (query: string) => void;
}>) {
  return (
    <EditorHead label={label} onBack={onBack}>
      <EditorInput
        ariaLabel="Search options"
        placeholder="Filter to…"
        value={query}
        onChange={onQuery}
      />
    </EditorHead>
  );
}

function OptionEditor({
  def,
  raw,
  setParam,
  onBack,
}: Readonly<{
  def: MultiSelectFilterParam;
  raw: string | null;
  setParam: SetParam;
  onBack: (() => void) | undefined;
}>) {
  const [query, setQuery] = useState("");
  return (
    <>
      <OptionSearch label={def.label} onBack={onBack} query={query} onQuery={setQuery} />
      <div className="wgi-editor-body">
        <MultiSelectRows def={def} raw={raw} q={query.trim().toLowerCase()} setParam={setParam} />
      </div>
    </>
  );
}

function DateEditor({
  def,
  raw,
  nowMs,
  setParam,
  onBack,
}: Readonly<{
  def: DateFilterParam;
  raw: string | null;
  nowMs: number;
  setParam: SetParam;
  onBack: (() => void) | undefined;
}>) {
  const range = raw === null ? null : def.decode(raw);
  const presets = datePresets(nowMs);
  const isCustomRange =
    range !== null && !presets.some((preset) => matchesPreset(preset, range, nowMs));

  const [query, setQuery] = useState("");
  const [view, setView] = useState<"list" | "range">(isCustomRange ? "range" : "list");
  const [fromDraft, setFromDraft] = useState(() =>
    range !== null && isCustomRange ? practiceDate(range.from) : "",
  );
  const [toDraft, setToDraft] = useState(() =>
    range !== null && isCustomRange ? practiceDate(range.to) : "",
  );

  const draftValid = fromDraft !== "" && toDraft !== "" && fromDraft <= toDraft;

  const apply = () => {
    const from = nyStartOfDayMs(fromDraft);
    const to = nyEndOfDayMs(toDraft);
    if (from !== null && to !== null && from <= to) setParam(def.key, def.encode({ from, to }));
  };

  if (view === "range") {
    return (
      <>
        <div className="wgi-editor-head">
          <DimButton
            label={def.label}
            onClick={(event) => {
              parkFocus(event);
              setView("list");
            }}
          />
          <span className="wgi-editor-readout" data-empty={fromDraft === "" || undefined}>
            {fromDraft === "" ? "Start" : dayLabel(fromDraft)}
            {" – "}
            {toDraft === "" ? "End" : dayLabel(toDraft)}
          </span>
        </div>
        <div className="wgi-editor-range">
          <CalendarRange
            className="wgi-editor-cal"
            from={fromDraft}
            to={toDraft}
            fallbackMonth={practiceDate(nowMs)}
            onChange={(from, to) => {
              setFromDraft(from);
              setToDraft(to);
            }}
          />
          <div className="wgi-editor-range-fields">
            <label>
              Start
              <input
                type="date"
                value={fromDraft}
                onChange={(event) => {
                  setFromDraft(event.target.value);
                }}
              />
            </label>
            <label>
              End
              <input
                type="date"
                value={toDraft}
                onChange={(event) => {
                  setToDraft(event.target.value);
                }}
              />
            </label>
            <button
              type="button"
              className="wgi-editor-apply"
              disabled={!draftValid}
              onClick={apply}
            >
              Apply
            </button>
          </div>
        </div>
      </>
    );
  }

  const q = query.trim().toLowerCase();
  return (
    <>
      <OptionSearch label={def.label} onBack={onBack} query={query} onQuery={setQuery} />
      <div className="wgi-editor-body">
        <TickRow
          label={def.anyLabel}
          checked={range === null}
          muted
          onClick={() => {
            setParam(def.key, null);
          }}
        />
        {presets.flatMap((preset) => {
          if (!preset.label.toLowerCase().includes(q)) return [];
          return (
            <TickRow
              key={preset.id}
              label={preset.label}
              checked={range !== null && matchesPreset(preset, range, nowMs)}
              onClick={() => {
                setParam(def.key, def.encode(preset.range));
              }}
            />
          );
        })}
        <TickRow
          label="Custom range"
          checked={isCustomRange}
          chevron
          onClick={(event) => {
            parkFocus(event);
            setQuery("");
            setView("range");
          }}
        />
      </div>
    </>
  );
}

function TextEditor({
  def,
  raw,
  setParam,
  onBack,
}: Readonly<{
  def: TextFilterParam;
  raw: string | null;
  setParam: SetParam;
  onBack: (() => void) | undefined;
}>) {
  const [draft, setDraft] = useState(() => (raw === null ? "" : (def.decode(raw) ?? "")));
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  return (
    <>
      <EditorHead label={def.label} onBack={onBack}>
        <EditorInput
          ariaLabel={def.label}
          placeholder={def.placeholder}
          value={draft}
          onChange={(value) => {
            setDraft(value);
            if (timer.current !== null) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => {
              setParam(def.key, value.trim() === "" ? null : value.trim());
            }, 150);
          }}
        />
      </EditorHead>
      <p className="wgi-editor-hint">{def.hint}</p>
    </>
  );
}
