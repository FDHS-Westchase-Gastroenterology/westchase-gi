import {
  Select,
  SelectContent,
  SelectOptions,
  SelectTrigger,
  SelectValue,
} from "@/design/ui/select";
import { clockOf } from "@/domains/scheduling/hours";

import { QUARTERS } from "./settings-model";

function MinuteSelect({
  label,
  value,
  choices,
  invalid,
  onChange,
}: Readonly<{
  label: string;
  value: number;
  choices: readonly number[];
  invalid?: boolean;
  onChange: (minute: number) => void;
}>) {
  const items = choices.map((minute) => ({ value: String(minute), label: clockOf(minute) }));
  return (
    <Select
      items={items}
      value={String(value)}
      onValueChange={(next) => {
        if (next !== null) onChange(Number(next));
      }}
    >
      <SelectTrigger aria-label={label} aria-invalid={invalid} className="settings-time-select">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectOptions items={items} />
      </SelectContent>
    </Select>
  );
}

/** Two times on the quarter hour, "8:00 AM to 5:00 PM", over the whole day unless told. */
export function HoursSelects({
  from,
  until,
  labels,
  choices = { from: QUARTERS.slice(0, -1), until: QUARTERS.slice(1) },
  invalid,
  onFrom,
  onUntil,
}: Readonly<{
  from: number;
  until: number;
  labels: Readonly<{ from: string; until: string }>;
  choices?: Readonly<{ from: readonly number[]; until: readonly number[] }>;
  /** Marks the second time when it can't end what the first starts. */
  invalid?: boolean;
  onFrom: (minute: number) => void;
  onUntil: (minute: number) => void;
}>) {
  return (
    <>
      <MinuteSelect label={labels.from} value={from} choices={choices.from} onChange={onFrom} />
      <span className="text-[0.8125rem] text-(--wgi-muted-ink)">to</span>
      <MinuteSelect
        label={labels.until}
        value={until}
        choices={choices.until}
        invalid={invalid}
        onChange={onUntil}
      />
    </>
  );
}
