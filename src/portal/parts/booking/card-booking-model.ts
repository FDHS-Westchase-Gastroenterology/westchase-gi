import type { CardBookCommand } from "@/domains/booking/contract";
import type { SchedulingFailureCode } from "@/domains/scheduling/contract/commands";
import type {
  MonthAvailability,
  MonthAvailabilityDay,
  MonthAvailabilityReason,
} from "@/domains/scheduling/contract/read-contracts";
import { clockLabel, timeWithinDay } from "@/platform/time/record-card-time";
import { calendarFormat, fullDate, shortDate } from "@/platform/time/week-calendar";

/* Booking from the record card (issue #344; Figma Ypf9ohpRcGWF5C9T9bSvWW,
   sections 09d–09f): month days, open blocks, closed reasons, nearest-slot
   recovery, squeeze-in options, draft state machine, and strip readouts.
   Days are practice-local YYYY-MM-DD, months YYYY-MM, times HH:MM. */

/** The booking month's day popover selector, shared with sheet-coexistence. */
export const DAY_POPOVER = ".wgi-day-popover";

const weekdayName = calendarFormat({ weekday: "long" });

export function addMonths(month: string, count: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function dayOf(
  availability: Readonly<MonthAvailability> | null,
  day: string,
): MonthAvailabilityDay | null {
  return availability?.days.find((row) => row.date === day) ?? null;
}

export function dayIsOpen(day: Readonly<MonthAvailabilityDay> | null): boolean {
  return day !== null && !day.past && day.open > 0;
}

export function dayAccessibleName(
  date: string,
  day: Readonly<MonthAvailabilityDay> | null,
): string {
  if (day === null || day.past) return fullDate(date);
  return `${fullDate(date)}, ${day.open === 0 ? "no open times" : `${String(day.open)} ${day.open === 1 ? "open time" : "open times"}`}`;
}

export interface OpenBlock {
  readonly providerId: string;
  readonly providerName: string;
  readonly locationId: string;
  readonly locationName: string;
  readonly times: readonly { readonly time: string; readonly taken: boolean }[];
}

export interface TakenTime {
  readonly day: string;
  readonly providerId: string;
  readonly locationId: string;
  readonly time: string;
}

export function openBlocks(
  day: Readonly<MonthAvailabilityDay>,
  taken: Readonly<TakenTime> | null = null,
): readonly OpenBlock[] {
  const blocks: OpenBlock[] = [];
  for (const entry of day.providers) {
    if (entry.locationId === null || entry.locationName === null) continue;
    const times = entry.open.map((start) => ({ time: start.time, taken: false }));
    if (
      taken !== null &&
      taken.day === day.date &&
      taken.providerId === entry.providerId &&
      taken.locationId === entry.locationId &&
      !times.some((start) => start.time === taken.time)
    ) {
      times.push({ time: taken.time, taken: true });
      times.sort((a, b) => a.time.localeCompare(b.time));
    }
    if (times.length === 0) continue;
    blocks.push({
      providerId: entry.providerId,
      providerName: entry.providerName,
      locationId: entry.locationId,
      locationName: entry.locationName,
      times,
    });
  }
  return blocks;
}

export function fullyBooked(day: Readonly<MonthAvailabilityDay>): readonly string[] {
  const open = new Set(
    day.providers.filter((entry) => entry.open.length > 0).map((entry) => entry.providerId),
  );
  const names = new Set<string>();
  for (const entry of day.providers) {
    if (entry.reason === "booked_out" && !open.has(entry.providerId)) names.add(entry.providerName);
  }
  return [...names];
}

export function daySubtitle(
  day: Readonly<MonthAvailabilityDay> | null,
  openCount: number,
  status: "loading" | "ready" | "failed",
): string {
  if (day === null) return status === "failed" ? "Couldn't load open times" : "Finding open times…";
  if (openCount === 0) return "No open times";
  return `${String(day.open)} open · ${String(day.booked)} of ${String(day.capacity)} booked`;
}

function reasonLabel(reason: MonthAvailabilityReason | null, date: string): string {
  if (reason === "no_hours") return `Not in on ${weekdayName(date)}s`;
  if (reason === "time_off") return "Time off";
  return "Fully booked";
}

export function closedReasons(
  day: Readonly<MonthAvailabilityDay>,
): readonly { readonly providerId: string; readonly name: string; readonly reason: string }[] {
  const lines: { providerId: string; name: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const entry of day.providers) {
    if (seen.has(entry.providerId)) continue;
    seen.add(entry.providerId);
    lines.push({
      providerId: entry.providerId,
      name: entry.providerName,
      reason: reasonLabel(entry.reason, day.date),
    });
  }
  return lines;
}

function minutesOf(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

export function nearestOpen(
  day: Readonly<MonthAvailabilityDay>,
  taken: Readonly<TakenTime>,
): { readonly providerId: string; readonly locationId: string; readonly time: string } | null {
  let best: { providerId: string; locationId: string; time: string; score: number } | null = null;
  const takenMinutes = minutesOf(taken.time);
  for (const entry of day.providers) {
    if (entry.locationId === null) continue;
    const same = entry.providerId === taken.providerId;
    for (const start of entry.open) {
      const startMinutes = minutesOf(start.time);
      const score =
        (same ? 0 : 10_000) +
        Math.abs(startMinutes - takenMinutes) * 2 +
        (startMinutes < takenMinutes ? 1 : 0);
      if (best === null || score < best.score)
        best = {
          providerId: entry.providerId,
          locationId: entry.locationId,
          time: start.time,
          score,
        };
    }
  }
  return best === null
    ? null
    : { providerId: best.providerId, locationId: best.locationId, time: best.time };
}

export function squeezeOptions(availability: Readonly<MonthAvailability>) {
  const offices = new Set(availability.locations.map((location) => location.id));
  const options: {
    readonly value: string;
    readonly providerId: string;
    readonly locationId: string;
    readonly label: string;
  }[] = [];
  for (const provider of availability.providers) {
    for (const location of provider.locations) {
      if (!offices.has(location.id)) continue;
      options.push({
        value: `${provider.id}:${location.id}`,
        providerId: provider.id,
        locationId: location.id,
        label: offices.size > 1 ? `${provider.name} · ${location.name}` : provider.name,
      });
    }
  }
  return options;
}

/* ---- The booking draft ---- */

export interface BookingDraft {
  readonly month: string;
  readonly typeId: string | null;
  readonly day: string;
  readonly providerId: string;
  readonly locationId: string;
  readonly time: string;
  readonly squeeze: boolean;
  readonly taken: TakenTime | null;
}

const CLEARED_START = { providerId: "", locationId: "", time: "", taken: null } as const;

export function initialBooking(today: string): BookingDraft {
  return {
    month: today.slice(0, 7),
    typeId: null,
    day: "",
    squeeze: false,
    ...CLEARED_START,
  };
}

export type BookingEvent =
  | {
      readonly type: "open";
      readonly day: string;
      readonly providerId: string;
      readonly locationId: string;
      readonly time: string;
    }
  | { readonly type: "day"; readonly day: string }
  | { readonly type: "squeeze"; readonly day: string }
  | { readonly type: "squeezeProvider"; readonly providerId: string; readonly locationId: string }
  | { readonly type: "squeezeTime"; readonly time: string }
  | { readonly type: "month"; readonly month: string }
  | { readonly type: "typeId"; readonly typeId: string }
  | { readonly type: "taken" };

export function bookingReducer(
  draft: Readonly<BookingDraft>,
  event: Readonly<BookingEvent>,
): BookingDraft {
  switch (event.type) {
    case "open":
      return {
        ...draft,
        day: event.day,
        providerId: event.providerId,
        locationId: event.locationId,
        time: event.time,
        squeeze: false,
        taken: null,
      };
    case "day":
      if (event.day === draft.day) return draft;
      return draft.squeeze
        ? { ...draft, day: event.day, taken: null }
        : { ...draft, day: event.day, ...CLEARED_START };
    case "squeeze":
      return draft.squeeze
        ? { ...draft, day: event.day, taken: null }
        : { ...draft, day: event.day, squeeze: true, ...CLEARED_START };
    case "squeezeProvider":
      return { ...draft, providerId: event.providerId, locationId: event.locationId };
    case "squeezeTime":
      return { ...draft, time: event.time };
    case "month":
      return { ...draft, month: event.month };
    case "typeId":
      if (event.typeId === draft.typeId) return draft;
      return draft.squeeze
        ? { ...draft, typeId: event.typeId, taken: null }
        : { ...draft, typeId: event.typeId, ...CLEARED_START };
    case "taken":
      if (draft.day === "" || draft.time === "") return draft;
      return {
        ...draft,
        taken: {
          day: draft.day,
          providerId: draft.providerId,
          locationId: draft.locationId,
          time: draft.time,
        },
        time: "",
        squeeze: false,
      };
    default:
      return draft;
  }
}

export interface BookingSubject {
  readonly patientId: string | null;
  readonly request: { readonly id: string; readonly version: number } | null;
}

export function bookCommandFor(
  draft: Readonly<BookingDraft>,
  availability: Readonly<MonthAvailability> | null,
  subject: Readonly<BookingSubject>,
): CardBookCommand | null {
  if (
    availability === null ||
    draft.typeId === null ||
    availability.appointmentType.id !== draft.typeId ||
    draft.day === "" ||
    draft.day < availability.today ||
    draft.providerId === "" ||
    draft.locationId === "" ||
    !timeWithinDay(draft.time) ||
    (subject.patientId === null && subject.request === null)
  )
    return null;
  return {
    patientId: subject.patientId,
    providerId: draft.providerId,
    locationId: draft.locationId,
    appointmentTypeId: draft.typeId,
    expectedTypeVersion: availability.appointmentType.version,
    start: { date: draft.day, time: draft.time },
    sourceRequestId: subject.request?.id ?? null,
    requestVersion: subject.request?.version ?? null,
  };
}

export function startWasTaken(code: SchedulingFailureCode): boolean {
  return code === "time_unavailable" || code === "provider_conflict";
}

export interface BookRefusal {
  readonly value: string;
  readonly detail: string;
  readonly reload: boolean;
}

function refusal(value: string, detail: string, reload = true): BookRefusal {
  return { value, detail, reload };
}

const REFUSALS = new Map<SchedulingFailureCode, BookRefusal>([
  ["request_stale_version", refusal("Request changed", "Someone else just changed this request.")],
  ["request_version_required", refusal("Request changed", "Reload the request to book it.")],
  ["request_already_booked", refusal("Already booked", "Someone else just booked this request.")],
  [
    "request_link_conflict",
    refusal("Linked elsewhere", "This request is now linked to a different patient."),
  ],
  ["request_not_actionable", refusal("Can't be booked", "This request is no longer open.")],
  ["type_changed", refusal("Visit type changed", "The visit type just changed.")],
  ["type_unavailable", refusal("Visit type retired", "That visit type can't be booked now.")],
  ["appointment_in_past", refusal("Time has passed", "That time has already passed.")],
  [
    "patient_conflict",
    refusal("Patient already booked", "This patient has an appointment at that time.", false),
  ],
  ["patient_archived", refusal("Patient archived", "That patient's record is archived.", false)],
  ["patient_not_found", refusal("Patient not found", "That patient's record is gone.", false)],
  ["provider_not_bookable", refusal("Can't book", "That provider is off booking in Settings.")],
  ["provider_not_eligible", refusal("Can't book", "That provider doesn't see this visit type.")],
  ["provider_unavailable", refusal("Can't book", "That provider is no longer on the schedule.")],
  ["location_closed", refusal("Can't book", "The office is closed that day.")],
  ["location_unavailable", refusal("Can't book", "That office is no longer on the schedule.")],
  ["outside_office_hours", refusal("Can't book", "That time is outside office hours.")],
  ["forbidden", refusal("Can't book", "Your role can't book appointments.", false)],
]);

export function bookRefusal(code: SchedulingFailureCode): BookRefusal | null {
  return REFUSALS.get(code) ?? null;
}

/* ---- The strip's readout ---- */

export type StripAction = "retry-read" | "next-month" | "retry-book" | "reload";

export interface BookingStripLine {
  readonly label: string;
  readonly value: string;
  readonly detail: string | null;
  readonly tone: "strong" | "muted" | "failed";
  readonly action: StripAction | null;
}

function waiting(value: string, label = "Appointment", action: StripAction | null = null) {
  return { label, value, detail: null, tone: "muted" as const, action };
}

export function bookingStripLine(
  input: Readonly<{
    draft: BookingDraft;
    availability: MonthAvailability | null;
    roster: MonthAvailability | null;
    status: "loading" | "ready" | "failed";
    bookFailed: boolean;
    refusal: BookRefusal | null;
  }>,
): BookingStripLine {
  const { draft, availability, roster, status } = input;
  if (input.refusal !== null)
    return {
      label: "Appointment",
      value: input.refusal.value,
      detail: input.refusal.detail,
      tone: "failed",
      action: input.refusal.reload ? "reload" : null,
    };
  if (input.bookFailed)
    return {
      label: "Appointment",
      value: "Couldn't book",
      detail: null,
      tone: "failed",
      action: "retry-book",
    };
  if (
    roster !== null &&
    draft.day !== "" &&
    timeWithinDay(draft.time) &&
    draft.providerId !== "" &&
    draft.locationId !== ""
  ) {
    const provider = roster.providers.find((entry) => entry.id === draft.providerId)?.name ?? "";
    const location = roster.locations.find((entry) => entry.id === draft.locationId)?.name ?? "";
    return {
      label: "Appointment",
      value: `${shortDate(draft.day)} · ${clockLabel(draft.time)}`,
      detail: [provider, location].filter((part) => part !== "").join(" · "),
      tone: "strong",
      action: null,
    };
  }
  if (status === "failed" && availability === null)
    return waiting("Couldn't load open times", "Appointment", "retry-read");
  if (availability === null) return waiting("Finding open times…");
  if (draft.day === "")
    return availability.days.every((day) => day.past || day.open === 0)
      ? waiting("No open times this month", "Appointment", "next-month")
      : waiting("Choose a time");
  if (draft.squeeze) return waiting(`${shortDate(draft.day)} · Enter a time`);
  return dayIsOpen(dayOf(availability, draft.day))
    ? waiting(`${shortDate(draft.day)} · Choose a time`)
    : waiting(`${shortDate(draft.day)} · Enter a time`, "No open times");
}
