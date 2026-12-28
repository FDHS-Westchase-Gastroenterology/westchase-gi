"use client";

import { useEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { ChevronDown, ChevronRight, ListFilter, X } from "@/design/icons";
import { PlainButton } from "@/design/ui/button";
import { RangeCalendar } from "@/design/ui/calendar-pickers";
import { createPopoverController } from "@/design/ui/controllers";
import type { PopoverController } from "@/design/ui/controllers";
import { Field, FieldLabel } from "@/design/ui/field";
import { PlainInput } from "@/design/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/design/ui/popover";
import { DateInput } from "@/design/ui/segment-inputs";
import { Toolbar, ToolbarButton } from "@/design/ui/toolbar";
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

function EditorPopover({
  children,
}: Readonly<Pick<ComponentProps<typeof PopoverContent<FilterKey>>, "children">>) {
  return (
    <PopoverContent className="wgi-editor" paint="card" align="start" collisionPadding={8}>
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
    <PlainInput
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
  const [adder] = useState(() => createPopoverController());
  const [editor] = useState(() => createPopoverController<FilterKey>());
  return (
    <>
      <Toolbar aria-label="Filters" className="wgi-filter-bar print-hide">
        <PopoverTrigger controller={adder} render={<ToolbarButton className="wgi-add-filter" />}>
          <ListFilter width={15} height={15} />
          Add filter
        </PopoverTrigger>
        {filterPills(active).map((pill) => (
          <ActivePill
            key={`${pill.key}:${pill.choice}`}
            pill={pill}
            editor={editor}
            nowMs={nowMs}
            onRemove={() => {
              onRemove(pill);
            }}
          />
        ))}
        {suggestions.map((suggestion) => {
          const def = filterByKey(suggestion.key);
          return (
            <ToolbarButton
              key={suggestionId(suggestion)}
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
            </ToolbarButton>
          );
        })}
      </Toolbar>
      {/* Beside the toolbar, not in it: a toggle inside a toolbar joins its arrow keys. */}
      <AddFilterPopover controller={adder} active={active} nowMs={nowMs} setParam={setParam} />
      <Popover controller={editor}>
        <EditorPopover>
          {({ payload: key }) =>
            key === undefined ? null : (
              <>
                <PopoverTitle className="sr-only">Filter by {filterByKey(key).label}</PopoverTitle>
                <FilterEditor
                  key={key}
                  def={filterByKey(key)}
                  raw={active.find((entry) => entry.key === key)?.raw ?? null}
                  nowMs={nowMs}
                  setParam={setParam}
                />
              </>
            )
          }
        </EditorPopover>
      </Popover>
    </>
  );
}

function AddFilterPopover({
  controller,
  active,
  nowMs,
  setParam,
}: Readonly<{
  controller: PopoverController;
  active: readonly ActiveFilter[];
  nowMs: number;
  setParam: SetParam;
}>) {
  const [viewKey, setViewKey] = useState<FilterKey | null>(null);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const categories = HOME_FILTERS.filter((def) => def.label.toLowerCase().includes(q));
  const viewDef = viewKey === null ? null : filterByKey(viewKey);
  const viewRaw =
    viewKey === null ? null : (active.find((entry) => entry.key === viewKey)?.raw ?? null);

  return (
    <Popover
      controller={controller}
      onOpenChange={(next) => {
        if (!next) {
          setViewKey(null);
          setQuery("");
        }
      }}
    >
      <EditorPopover>
        <PopoverTitle className="sr-only">Add filter</PopoverTitle>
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
                  <PlainButton
                    className="wgi-editor-row"
                    onClick={() => {
                      setViewKey(def.key);
                      setQuery("");
                    }}
                  >
                    {def.label}
                    <ChevronRight data-chevron="true" width={14} height={14} />
                  </PlainButton>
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
  editor,
  nowMs,
  onRemove,
}: Readonly<{
  pill: FilterPill;
  editor: PopoverController<FilterKey>;
  nowMs: number;
  onRemove: () => void;
}>) {
  const def = filterByKey(pill.key);
  const value = filterValueLabel(def, pill.raw, nowMs);

  return (
    <span className="wgi-pill" data-pill={pill.key}>
      <PopoverTrigger
        controller={editor}
        payload={pill.key}
        render={<ToolbarButton className="wgi-pill-label" />}
      >
        <span className="wgi-pill-key">{def.label}</span>
        <span className="wgi-pill-value">{value}</span>
      </PopoverTrigger>
      <ToolbarButton
        className="wgi-pill-remove"
        aria-label={`Remove ${def.label} ${value} filter`}
        onClick={onRemove}
      >
        <X width={13} height={13} strokeWidth={2.2} />
      </ToolbarButton>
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

function DimButton({ label, onClick }: Readonly<{ label: string; onClick: () => void }>) {
  return (
    <PlainButton className="wgi-editor-dim" onClick={onClick}>
      {label}
      <ChevronDown width={12} height={12} strokeWidth={2.2} />
    </PlainButton>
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
            onClick={() => {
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
          <RangeCalendar
            className="wgi-editor-cal"
            from={fromDraft}
            to={toDraft}
            today={practiceDate(nowMs)}
            takeFocus
            onChange={(from, to) => {
              setFromDraft(from);
              setToDraft(to);
            }}
          />
          <div className="wgi-editor-range-fields">
            <Field>
              <FieldLabel>Start</FieldLabel>
              <DateInput
                value={fromDraft === "" ? null : fromDraft}
                onValueChange={(value) => {
                  setFromDraft(value ?? "");
                }}
              />
            </Field>
            <Field>
              <FieldLabel>End</FieldLabel>
              <DateInput
                value={toDraft === "" ? null : toDraft}
                onValueChange={(value) => {
                  setToDraft(value ?? "");
                }}
              />
            </Field>
            <PlainButton className="wgi-editor-apply" disabled={!draftValid} onClick={apply}>
              Apply
            </PlainButton>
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
          onClick={() => {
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
