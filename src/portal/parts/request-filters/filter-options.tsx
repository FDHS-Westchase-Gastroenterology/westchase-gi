"use client";

import { Fragment } from "react";
import type { ReactNode } from "react";

import { Check, ChevronRight } from "@/design/icons";
import { PlainButton } from "@/design/ui/button";
import { Checkbox, CheckboxGroup } from "@/design/ui/checkbox";
import { PlainToggle } from "@/design/ui/toggle-group";
import type { FilterKey, MultiSelectFilterParam } from "@/domains/requests/contract/filters";

import "./request-filters.css";

/* The editor's option rows: the checkable tick row ("Any …", Received
   presets, Custom range) and the multi-select checkbox rows. */

type SetParam = (key: FilterKey, raw: string | null) => void;

export function TickRow({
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

/* Resting state is every value checked and no param (filter-bar brief §5.3):
   a full set never writes a chip, and unchecking the last value restores the
   set. Each row is two targets — the checkbox toggles its values; the label
   isolates them (Only) or, when they are the whole selection, brings all
   back. A tree dimension puts a parent row over its members: the parent's
   box is mixed while only some are checked, and it toggles all of them. */
export function MultiSelectRows({
  def,
  raw,
  q,
  setParam,
}: Readonly<{
  def: MultiSelectFilterParam;
  raw: string | null;
  q: string;
  setParam: SetParam;
}>) {
  const allValues = def.options.map((option) => option.value);
  const familyOf = new Map(def.options.map((option) => [option.value, option.group]));
  const decoded = raw === null ? null : def.decode(raw);
  /* `selected` keeps option order; the Set answers membership in the rows. */
  const selected = decoded === null || decoded.length === allValues.length ? allValues : decoded;
  const selectedSet = new Set(selected);
  const allChecked = selected.length === allValues.length;

  const commit = (picked: readonly string[]) => {
    const pickedSet = new Set(picked);
    const next = allValues.filter((value) => pickedSet.has(value));
    setParam(
      def.key,
      next.length === 0 || next.length === allValues.length ? null : def.encode(next),
    );
  };

  /* `box` is the row's checkbox; pressing the label picks `values` alone. */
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

  /* A family is one group of its own: the parent's box answers for every
     member, shown or searched away. A search for the parent keeps them all. */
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
          const others = selected.filter((value) => familyOf.get(value) !== group.value);
          commit([...others, ...next]);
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
      <TickRow
        label={def.anyLabel}
        checked={allChecked}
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
    </>
  );
}
