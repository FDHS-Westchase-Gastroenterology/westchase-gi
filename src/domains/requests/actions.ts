"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { fetchStaffNameMap } from "@/domains/staff/server/staff-identity";
import { requireRole } from "@/platform/session/auth";
import { nullWhenUnavailable } from "@/platform/session/availability";
import type { FollowUpChoice } from "@/platform/time/business-time";

import type { RequestCommandInput } from "./contract/command-intent";
import { contactCompletionInputSchema } from "./contract/contact-completion";
import type { ContactCompletionInput } from "./contract/contact-completion";
import type { HomeLine } from "./contract/home-line";
import { INTAKE_FIELDS, staffRequestInputSchema } from "./contract/intake";
import type { CreateStaffRequestResult, IntakeField, StaffRequestDraft } from "./contract/intake";
import { requestIdSchema } from "./contract/record";
import type { FullRecord } from "./contract/record";
import type { CommandOutcome, ContactOutcome, ManualClosureReason } from "./contract/workflow";
import { addNote, executeRequestCommand } from "./server/commands";
import { lineFor } from "./server/home-line-for";
import { fetchWorkedRow } from "./server/queue";
import { fetchFullRecords } from "./server/record-reads";
import { createRequest } from "./server/staff-request";

interface Common {
  readonly requestId: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
}

async function run(
  input: Readonly<
    Common & {
      command: RequestCommandInput;
      note?: string;
    }
  >,
): Promise<CommandOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const result = await executeRequestCommand(session, input);
  if (result.ok) revalidatePath("/admin");
  return result;
}

export async function recordContactAttempt(
  input: Readonly<
    Common & {
      outcome: ContactOutcome;
      /** A missing callback is invalid. Use recordContactAndClose for No call. */
      callAgain: Readonly<FollowUpChoice> | null;
      note?: string;
    }
  >,
): Promise<CommandOutcome> {
  return run({
    ...input,
    command: {
      kind: "record_contact_attempt",
      outcome: input.outcome,
      callAgain: input.callAgain,
    },
  });
}

/** Record the contact fact and finish the request as one reversible decision. */
export async function recordContactAndClose(
  input: Readonly<ContactCompletionInput>,
): Promise<CommandOutcome> {
  const parsed = contactCompletionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  return run({
    ...parsed.data,
    command: { kind: "record_contact_and_close", outcome: parsed.data.outcome },
  });
}

export interface AppointmentChoice {
  readonly date: string;
  readonly hour: number;
  readonly minute: number;
}

export async function confirmBookingHandoff(
  input: Readonly<Common & { appointment: Readonly<AppointmentChoice> }>,
): Promise<CommandOutcome> {
  return run({
    ...input,
    command: { kind: "confirm_booking_handoff", appointment: input.appointment },
  });
}

export async function closeRequest(
  input: Readonly<Common & { reason: ManualClosureReason; note?: string }>,
): Promise<CommandOutcome> {
  return run({
    ...input,
    command: { kind: "close_request", reason: input.reason },
    note: input.note,
  });
}

export type AddRequestNoteResult =
  | { readonly ok: true; readonly message: string }
  | { readonly ok: false; readonly code: "invalid" | "unavailable"; readonly message: string };

const NOTE_WRITE_ERROR =
  "We couldn’t confirm this note was saved. Your note is still here. Check the notes before trying again.";
const NOTE_REFUSED = {
  ok: false,
  code: "invalid",
  message: NOTE_WRITE_ERROR,
} as const satisfies AddRequestNoteResult;

export async function addRequestNote(
  _previous: Readonly<AddRequestNoteResult> | null,
  formData: FormData,
): Promise<AddRequestNoteResult> {
  const session = await requireRole("staff").catch(nullWhenUnavailable);
  if (session === null) return { ok: false, code: "unavailable", message: NOTE_WRITE_ERROR };

  const requestId = formData.get("requestId");
  const rawNote = formData.get("note");
  if (rawNote instanceof File || rawNote === null) return NOTE_REFUSED;

  const note = rawNote.trim();
  if (note.length === 0 || note.length > 2000) return NOTE_REFUSED;
  if (requestId instanceof File || requestId === null || requestId.trim().length === 0) {
    return NOTE_REFUSED;
  }

  const saved = await addNote(session, { requestId, note });
  if (!saved) return { ok: false, code: "unavailable", message: NOTE_WRITE_ERROR };

  revalidatePath("/admin");
  return { ok: true, message: "Note added." };
}

export type ReadFullRecordResult =
  | { readonly ok: true; readonly record: FullRecord }
  | { readonly ok: false; readonly code: "not_found" | "unavailable" };

export async function readFullRecord(requestId: string): Promise<ReadFullRecordResult> {
  await requireRole("staff", { unauthenticated: "throw" });
  const id = requestIdSchema.safeParse(requestId);
  if (!id.success) return { ok: false, code: "unavailable" };
  try {
    const record = (await fetchFullRecords([id.data])).at(0);
    return record === undefined ? { ok: false, code: "not_found" } : { ok: true, record };
  } catch {
    console.error("[requests] full record read failed");
    return { ok: false, code: "unavailable" };
  }
}

const idempotencyKeySchema = z.uuid();
const stringSchema = z.string();

export async function createStaffRequest(
  _previous: Readonly<CreateStaffRequestResult> | null,
  formData: FormData,
): Promise<CreateStaffRequestResult> {
  const session = await requireRole("staff", { unauthenticated: "throw" }).catch(
    nullWhenUnavailable,
  );

  const stringValue = (field: IntakeField): string => {
    const value = formData.get(field);
    const parsed = stringSchema.safeParse(value);
    return parsed.success ? parsed.data : "";
  };
  const values: StaffRequestDraft = {
    name: stringValue("name"),
    phone: stringValue("phone"),
    email: stringValue("email"),
    location: stringValue("location"),
    time: stringValue("time"),
    message: stringValue("message"),
  };
  const input = staffRequestInputSchema.safeParse(values);
  const idempotencyKey = idempotencyKeySchema.safeParse(formData.get("idempotencyKey"));

  if (session === null) {
    return {
      ok: false,
      code: "unavailable",
      values,
      idempotencyKey: idempotencyKey.success ? idempotencyKey.data : null,
    };
  }

  if (!input.success || !idempotencyKey.success) {
    const fieldErrors: Partial<Record<IntakeField, string>> = {};
    if (!input.success) {
      const tree = z.treeifyError(input.error);
      for (const field of INTAKE_FIELDS) {
        const error = tree.properties?.[field]?.errors[0];
        if (error !== undefined) fieldErrors[field] = error;
      }
    }
    return {
      ok: false,
      code: "validation",
      values,
      idempotencyKey: idempotencyKey.success ? idempotencyKey.data : null,
      fieldErrors,
    };
  }

  const created = await createRequest(session, {
    idempotencyKey: idempotencyKey.data,
    request: input.data,
  });
  if (!created.ok) {
    return { ok: false, code: created.code, values, idempotencyKey: idempotencyKey.data };
  }

  revalidatePath("/admin");
  return { ok: true, requestId: created.requestId, name: input.data.name };
}

export type WeekRecordLineResult =
  | { readonly ok: true; readonly line: HomeLine }
  | { readonly ok: false; readonly code: "not_found" | "unavailable" };

/** The line the full-record sheet opens with for an appointment's request,
   built the way Home builds its rows. The id may come from the address
   (`?request=`), so anything that isn't one is no record. */
export async function readWeekRecordLine(requestId: string): Promise<WeekRecordLineResult> {
  await requireRole("staff", { unauthenticated: "throw" });
  if (!z.uuid().safeParse(requestId).success) return { ok: false, code: "not_found" };
  const now = new Date();
  try {
    const [row, names] = await Promise.all([fetchWorkedRow(requestId, now), fetchStaffNameMap()]);
    if (row === null) return { ok: false, code: "not_found" };
    return { ok: true, line: lineFor(row, now, names) };
  } catch {
    return { ok: false, code: "unavailable" };
  }
}
