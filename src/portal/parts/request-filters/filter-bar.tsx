"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Check, ChevronDown, ChevronRight, ListFilter, X } from "@/design/icons";
import { PlainButton } from "@/design/ui/button";
import { RangeCalendar } from "@/design/ui/calendar-pickers";
import { Checkbox, CheckboxGroup } from "@/design/ui/checkbox";
import { createPopoverController } from "@/design/ui/controllers";
import type { PopoverController } from "@/design/ui/controllers";
import { Field, FieldLabel } from "@/design/ui/field";
import { PlainInput } from "@/design/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/design/ui/popover";
import { DateInput } from "@/design/ui/segment-inputs";
import { PlainToggle } from "@/design/ui/toggle-group";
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

import "./request-filters.css";

/* The filter bar (brief §2.2): Add Filter, active pills, suggestion pills, and option/date/text editors. */

type SetParam = (key: FilterKey, raw: string | null) => void;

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

function EditorHead({
  label,
  onBack,
  children,
}: Readonly<{ label: string; onBack?: () => void; children: ReactNode }>) {
  if (onBack === undefined) return <>{children}</>;
  return (
    <div className="wgi-editor-head">
      <PlainButton className="wgi-editor-dim" onClick={onBack}>
        {label}
        <ChevronDown width={12} height={12} strokeWidth={2.2} />
      </PlainButton>
      {children}
    </div>
  );
}

function TickRow({
  label,
  checked,
  muted = false,
  chevron = false,
  onClick,
}: Readonly<{
  label: string;
  checked: boolean;
  muted?: boolean;
  chevron?: boolean;
  onClick: () => void;
}>) {
  return (
    <div className="wgi-editor-opt">
      <PlainToggle
        data-muted={muted ? "true" : undefined}
        className="wgi-editor-row"
        pressed={checked}
        onPressedChange={onClick}
      >
        <span aria-hidden="true" className="wgi-editor-tick">
          {checked ? <Check width={13} height={13} strokeWidth={2.6} /> : null}
        </span>
        {label}
        {chevron ? <ChevronRight data-chevron="true" width={14} height={14} /> : null}
      </PlainToggle>
    </div>
  );
}

export function FilterBar({
  active,
  suggestions,
  nowMs,
  setParam,
  onRemove,
  onActivate,
}: Readonly<{
  active: readonly ActiveFilter[];
  suggestions: readonly FilterSuggestion[];
  nowMs: number;
  setParam: SetParam;
  onRemove: (pill: FilterPill) => void;
  onActivate: (suggestion: FilterSuggestion) => void;
}>) {
  const [adder] = useState(() => createPopoverController());
  const [editor] = useState(() => createPopoverController<FilterKey>());

  return (
    <>
      <Toolbar aria-label="Filters" className="wgi-filter-bar print-hide">
        <PopoverTrigger controller={adder} render={<ToolbarButton className="wgi-add-filter" />}>
          <ListFilter width={15} height={15} />
          Add filter
        </PopoverTrigger>
        {filterPills(active).map((pill) => {
          const def = filterByKey(pill.key);
          const value = filterValueLabel(def, pill.raw, nowMs);
          return (
            <span key={`${pill.key}:${pill.choice}`} className="wgi-pill" data-pill={pill.key}>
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
                onClick={() => {
                  onRemove(pill);
                }}
              >
                <X width={13} height={13} strokeWidth={2.2} />
              </ToolbarButton>
            </span>
          );
        })}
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
                <span className="text-(length:--pt-2xs) font-semibold text-wgi-muted tabular-nums">
                  {suggestion.count}
                </span>
              )}
            </ToolbarButton>
          );
        })}
      </Toolbar>
      <AddFilterPopover controller={adder} active={active} nowMs={nowMs} setParam={setParam} />
      <Popover controller={editor}>
        <PopoverContent<FilterKey>
          className="wgi-editor"
          paint="card"
          align="start"
          collisionPadding={8}
        >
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
        </PopoverContent>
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
      <PopoverContent className="wgi-editor" paint="card" align="start" collisionPadding={8}>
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
      </PopoverContent>
    </Popover>
  );
}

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
  if (def.type === "text")
    return <TextEditor def={def} raw={raw} setParam={setParam} onBack={onBack} />;
  if (def.type === "date")
    return <DateEditor def={def} raw={raw} nowMs={nowMs} setParam={setParam} onBack={onBack} />;
  return <OptionEditor def={def} raw={raw} setParam={setParam} onBack={onBack} />;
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
  onBack?: () => void;
}>) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const allValues = def.options.map((option) => option.value);
  const familyOf = new Map(def.options.map((option) => [option.value, option.group]));
  const decoded = raw === null ? null : def.decode(raw);
  const selected = decoded === null || decoded.length === allValues.length ? allValues : decoded;
  const selectedSet = new Set(selected);

  const commit = (picked: readonly string[]) => {
    const pickedSet = new Set(picked);
    const next = allValues.filter((value) => pickedSet.has(value));
    setParam(
      def.key,
      next.length === 0 || next.length === allValues.length ? null : def.encode(next),
    );
  };

  const row = (label: string, values: readonly string[], box: ReactNode, depth: 0 | 1 = 0) => {
    const checked = values.every((value) => selectedSet.has(value));
    const sole = checked && selected.length === values.length;
    return (
      <div className="wgi-editor-opt" data-multi="true" data-depth={depth || undefined}>
        {box}
        <PlainButton
          className="wgi-editor-row"
          aria-label={sole ? `${label}: Check all` : `${label}: Only`}
          onClick={() => {
            commit(sole ? allValues : values);
          }}
        >
          {label}
        </PlainButton>
        <span aria-hidden="true" className="wgi-editor-quick" data-target="check">
          {checked ? "Uncheck" : "Check"}
        </span>
        <span aria-hidden="true" className="wgi-editor-quick" data-target="label">
          {sole ? "Check all" : "Only"}
        </span>
      </div>
    );
  };

  const optionRow = (option: MultiSelectFilterParam["options"][number], depth: 0 | 1 = 0) => (
    <Fragment key={option.value}>
      {row(
        option.label,
        [option.value],
        <Checkbox className="wgi-editor-box" value={option.value} aria-label={option.label} />,
        depth,
      )}
    </Fragment>
  );

  const matches = (label: string) => label.toLowerCase().includes(q);
  const familyRows = (group: MultiSelectFilterParam["groups"][number]) => {
    const members = def.options.filter((option) => option.group === group.value);
    const values = members.map((member) => member.value);
    const shown = matches(group.label)
      ? members
      : members.filter((member) => matches(member.label));
    if (shown.length === 0) return null;
    return (
      <CheckboxGroup
        key={group.value}
        aria-label={group.label}
        allValues={values}
        value={values.filter((value) => selectedSet.has(value))}
        onValueChange={(next) => {
          commit([...selected.filter((value) => familyOf.get(value) !== group.value), ...next]);
        }}
      >
        {row(
          group.label,
          values,
          <Checkbox className="wgi-editor-box" parent aria-label={group.label} />,
        )}
        {shown.map((member) => optionRow(member, 1))}
      </CheckboxGroup>
    );
  };

  return (
    <>
      <EditorHead label={def.label} onBack={onBack}>
        <EditorInput
          ariaLabel="Search options"
          placeholder="Filter to…"
          value={query}
          onChange={setQuery}
        />
      </EditorHead>
      <div className="wgi-editor-body">
        <TickRow
          label={def.anyLabel}
          checked={selected.length === allValues.length}
          muted
          onClick={() => {
            commit(allValues);
          }}
        />
        <CheckboxGroup aria-label={def.label} value={[...selected]} onValueChange={commit}>
          {def.options.map((option, index) => {
            const group = def.groups.find((candidate) => candidate.value === option.group);
            if (group === undefined) return matches(option.label) ? optionRow(option) : null;
            return def.options[index - 1]?.group === group.value ? null : familyRows(group);
          })}
        </CheckboxGroup>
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
  onBack?: () => void;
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

  if (view === "range") {
    const draftValid = fromDraft !== "" && toDraft !== "" && fromDraft <= toDraft;
    return (
      <>
        <EditorHead
          label={def.label}
          onBack={() => {
            setView("list");
          }}
        >
          <span className="wgi-editor-readout" data-empty={fromDraft === "" || undefined}>
            {fromDraft === "" ? "Start" : dayLabel(fromDraft)}
            {" – "}
            {toDraft === "" ? "End" : dayLabel(toDraft)}
          </span>
        </EditorHead>
        <div className="flex flex-col">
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
            {(
              [
                ["Start", fromDraft, setFromDraft],
                ["End", toDraft, setToDraft],
              ] as const
            ).map(([label, value, set]) => (
              <Field key={label}>
                <FieldLabel>{label}</FieldLabel>
                <DateInput
                  value={value === "" ? null : value}
                  onValueChange={(next) => {
                    set(next ?? "");
                  }}
                />
              </Field>
            ))}
            <PlainButton
              className="wgi-editor-apply"
              disabled={!draftValid}
              onClick={() => {
                const from = nyStartOfDayMs(fromDraft);
                const to = nyEndOfDayMs(toDraft);
                if (from !== null && to !== null && from <= to)
                  setParam(def.key, def.encode({ from, to }));
              }}
            >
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
      <EditorHead label={def.label} onBack={onBack}>
        <EditorInput
          ariaLabel="Search options"
          placeholder="Filter to…"
          value={query}
          onChange={setQuery}
        />
      </EditorHead>
      <div className="wgi-editor-body">
        <TickRow
          label={def.anyLabel}
          checked={range === null}
          muted
          onClick={() => {
            setParam(def.key, null);
          }}
        />
        {presets.flatMap((preset) =>
          preset.label.toLowerCase().includes(q)
            ? [
                <TickRow
                  key={preset.id}
                  label={preset.label}
                  checked={range !== null && matchesPreset(preset, range, nowMs)}
                  onClick={() => {
                    setParam(def.key, def.encode(preset.range));
                  }}
                />,
              ]
            : [],
        )}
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
  onBack?: () => void;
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
      <p className="border-t border-line px-[0.9rem] py-(--ps-2) text-(length:--pt-2xs) text-muted-ink">
        {def.hint}
      </p>
    </>
  );
}
