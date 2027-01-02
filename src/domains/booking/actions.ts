"use server";

import { revalidatePath } from "next/cache";

import type { RequestLocation } from "@/domains/practice/request-locations";
import type { SchedulingFailureCode } from "@/domains/scheduling/contract/commands";
import type { MonthAvailability } from "@/domains/scheduling/contract/read-contracts";
import { readMonthAvailability } from "@/domains/scheduling/server/calendar/month";
import { readTypeChoices } from "@/domains/scheduling/server/calendar/week-provider";
import { requireRole } from "@/platform/session/auth";

import { defaultTypeId } from "./contract";
import type { CardBookCommand, CardBookOutcome, CardType } from "./contract";
import { bookCard } from "./server/book";

/* The record card books from its own calendar (issue #344): one read for
   the month a linked patient can be booked into — the active appointment
   types and the open starts per provider for the chosen one — and the
   scheduling `book` command carrying the request it came from. Both
   return outcomes rather than throwing, so a throw on the client is only
   ever the transport.

   Home and the Schedule's request record book a person known only by
   their request: its month is read with no patient, and its Book sends no
   patient either. The server then books the patient linked to the request,
   registering the requester from the request first when there is none
   (server/register.ts). A request that is gone answers `not_found`, one
   that changed since it was read answers `request_stale_version`, and a
   registration that could not be written answers `unavailable`, which the
   card offers to try again. A retry under the same key finds the request
   already linked and books the same patient, so the scheduling command it
   sends is the one the key first carried.

   The patient record's Book another (issue #356) books a known patient
   with no request behind it, the way the Schedule's open time does: the
   command carries the patient and no source request. A command with
   neither is refused as invalid. */

type CardMonthOutcome =
  | {
      readonly ok: true;
      readonly types: readonly CardType[];
      readonly availability: MonthAvailability;
    }
  | { readonly ok: false; readonly code: SchedulingFailureCode | "no_types" };

export async function readCardMonth(
  input: Readonly<{
    month: string;
    /** Null on the first read: the server picks the default type. */
    appointmentTypeId: string | null;
    location: RequestLocation;
    /** Null for a requester not registered yet: no patient's visits to avoid. */
    patientId: string | null;
  }>,
): Promise<CardMonthOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const choices = await readTypeChoices(session);
  if (!choices.ok) return { ok: false, code: choices.code };
  const types = choices.items;
  const typeId =
    input.appointmentTypeId !== null && types.some((type) => type.id === input.appointmentTypeId)
      ? input.appointmentTypeId
      : defaultTypeId(types);
  if (typeId === null) return { ok: false, code: "no_types" };
  const availability = await readMonthAvailability(session, {
    month: input.month,
    appointmentTypeId: typeId,
    location: input.location,
    patientId: input.patientId,
  });
  if (!availability.ok) return { ok: false, code: availability.code };
  return { ok: true, types, availability };
}

export async function bookFromCard(
  input: Readonly<{ idempotencyKey: string; command: CardBookCommand }>,
): Promise<CardBookOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const outcome = await bookCard(session, input);
  if (outcome.ok) {
    revalidatePath("/admin");
    revalidatePath("/admin/schedule");
  }
  return outcome;
}
