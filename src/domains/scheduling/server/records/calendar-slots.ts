import { z } from "zod";

import { TIME_OFF_REASONS } from "@/domains/scheduling/contract/settings-contracts";
import { reservationFor } from "@/domains/scheduling/server/hours-rules";
import type { Closure, Exception, Timing } from "@/domains/scheduling/server/model";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  codeable,
  codeAmong,
  codeOf,
  extCode,
  refTo,
  withExtensions,
} from "@/platform/medplum/fhir";
import type { Schedule, Slot, Stored } from "@/platform/medplum/fhir";
import { MEDPLUM, SYSTEM } from "@/platform/medplum/names";
import type { Span } from "@/platform/time/intervals";
import { daySpan, wallTime } from "@/platform/time/practice-clock";

import type { Office } from "./office-record";
import { OFFICE_CAPACITY } from "./office-record";
import type { Provider } from "./provider-record";
import { atOffice } from "./scheduling-parameters";

/* Everything on a calendar is a `Slot`: what a visit holds, and what single days add to or take
   from the weekly hours. Medplum reads the status; `serviceCategory` says what each one is. */

export type SlotUse = "blocked" | "closure" | "extra" | "office" | "preparation" | "visit";

const slotOn = (
  schedule: Pick<Schedule, "id"> | string,
  use: SlotUse,
  { from, until }: Span,
  status: Slot["status"],
): Slot => ({
  resourceType: "Slot",
  schedule: refTo("Schedule", typeof schedule === "string" ? schedule : (schedule.id ?? "")),
  serviceCategory: [codeable(SYSTEM.slotUse, use)],
  status,
  start: new Date(from).toISOString(),
  end: new Date(until).toISOString(),
});

export const slotUse = (slot: Slot) => codeAmong(slot.serviceCategory, SYSTEM.slotUse);

export const spanOf = ({ start, end }: Slot): Span => ({
  from: Date.parse(start),
  until: Date.parse(end),
});

/* What a visit holds. */

/** The time a visit holds, as Medplum itself reserves it: the visit and its preparation on the
 * provider's calendar, and the visit at the office. */
export function reservationSlots(
  { calendar }: Pick<Provider, "calendar">,
  { schedule }: Pick<Office, "schedule">,
  startsAt: number,
  timing: Timing,
): readonly Slot[] {
  const held = reservationFor(startsAt, timing);
  const visit = reservationFor(startsAt, {
    ...timing,
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
  });
  const preparation = (span: Span, comment: string) =>
    span.from === span.until
      ? []
      : [{ ...slotOn(calendar, "preparation", span, "busy-unavailable"), comment }];
  return [
    slotOn(calendar, "visit", visit, "busy"),
    ...preparation({ from: held.from, until: visit.from }, "buffer before appointment"),
    ...preparation({ from: visit.until, until: held.until }, "buffer after appointment"),
    {
      ...slotOn(schedule, "office", visit, "busy"),
      extension: [{ url: MEDPLUM.slotCapacity, valuePositiveInt: OFFICE_CAPACITY }],
    },
  ];
}

/* What single days change. */

export interface StoredException extends Exception {
  readonly slot: Stored<Slot>;
}
export interface StoredClosure extends Closure {
  readonly slot: Stored<Slot>;
}

export const toExceptionSlot = (
  exception: Omit<Exception, "id">,
  { calendar, extras }: { readonly calendar: string; readonly extras: string },
): Slot => ({
  ...(exception.kind === "available"
    ? slotOn(extras, "extra", exception, "free")
    : slotOn(calendar, "blocked", exception, "busy-unavailable")),
  ...(exception.officeId === null ? {} : { serviceType: [atOffice(exception.officeId)] }),
  ...withExtensions(extCode("time-off-reason", exception.reason)),
});

const exceptionSchema = z.object({
  kind: z.enum(["available", "unavailable"]),
  officeId: z.string().nullable(),
  reason: z.enum(TIME_OFF_REASONS).nullable(),
});

/** What a `Slot` changes for a day, or null when it holds a visit. */
export function fromExceptionSlot(slot: Stored<Slot>): StoredException | null {
  const use = slotUse(slot);
  if (use === "visit" || use === "preparation") return null;
  const parsed = exceptionSchema.safeParse({
    kind: use === "extra" ? "available" : use === "blocked" ? "unavailable" : null,
    officeId: codeAmong(slot.serviceType, SYSTEM.service),
    reason: codeOf(slot, "time-off-reason"),
  });
  // Extra time is always at one office; without one it would open both.
  if (!parsed.success || (use === "extra") !== (slot.status === "free")) {
    throw new MedplumFailure("integrity");
  }
  if (use === "extra" && parsed.data.officeId === null) throw new MedplumFailure("integrity");
  return { ...parsed.data, ...spanOf(slot), id: slot.id, slot };
}

export const toClosureSlot = (
  office: Pick<Office, "schedule">,
  { date, note }: Pick<Closure, "date" | "note">,
): Slot => ({
  ...slotOn(office.schedule, "closure", daySpan(date), "busy-unavailable"),
  ...(note === null ? {} : { comment: note }),
});

/** The closed day a `Slot` on an office's schedule stands for, or null when it holds a visit. */
export function fromClosureSlot(slot: Stored<Slot>, officeId: string): StoredClosure | null {
  if (slotUse(slot) === "office") return null;
  if (slotUse(slot) !== "closure") throw new MedplumFailure("integrity");
  return {
    id: slot.id,
    officeId,
    date: wallTime(Date.parse(slot.start)).date,
    note: slot.comment ?? null,
    slot,
  };
}

export const isReservation = (slot: Slot) => {
  const use = slotUse(slot);
  return use === "visit" || use === "preparation" || use === "office";
};
