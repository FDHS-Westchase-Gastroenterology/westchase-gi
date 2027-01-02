import { cssVars } from "./week-hours";

/* Shared count and hour-mark components for the Day and Week time grids. */

export function CountLabel({
  count,
}: Readonly<{ count: Readonly<{ readonly value: string | null; readonly word: string }> | null }>) {
  if (count === null) return null;
  return count.value === null ? (
    <b>{count.word}</b>
  ) : (
    <>
      <b>{count.value}</b> {count.word}
    </>
  );
}

export function HourMarks({
  hours,
  className,
}: Readonly<{
  hours: readonly Readonly<{ readonly minute: number; readonly label: string }>[];
  className: string;
}>) {
  return (
    <>
      {hours.map((hour) => (
        <span key={hour.minute} className={className} style={cssVars({ "--top": hour.minute })}>
          {hour.label}
        </span>
      ))}
    </>
  );
}
