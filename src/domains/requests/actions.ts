"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireRole } from "@/platform/session/auth";
import { nullWhenUnavailable } from "@/platform/session/availability";

import { requestCommandInputSchema } from "./contract/command";
import type { RequestCommandInput, RequestCommandOutcome } from "./contract/command";
import type { HomeLine } from "./contract/home-line";
import { INTAKE_FIELDS, staffRequestInputSchema } from "./contract/intake";
import type { CreateStaffRequestResult, IntakeField, StaffRequestDraft } from "./contract/intake";
import { requestIdSchema } from "./contract/record";
import type { FullRecord } from "./contract/record";
import { addNote, executeRequestCommand } from "./server/commands";
import { readHomeLine } from "./server/home-line-for";
import { readFullRecord as readRecord } from "./server/record-reads";
import { createRequest } from "./server/staff-request";

/** Records one staff decision about a request. Input that is no command is refused unread. */
export async function commandRequest(input: RequestCommandInput): Promise<RequestCommandOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const parsed = requestCommandInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const outcome = await executeRequestCommand(session, parsed.data);
  if (outcome.ok) revalidatePath("/admin");
  return outcome;
}

const idempotencyKeySchema = z.uuid();

export type AddRequestNoteResult =
  | { readonly ok: true; readonly message: string }
  | { readonly ok: false; readonly code: "invalid" | "unavailable"; readonly message: string };

const NOTE_WRITE_ERROR =
  "We couldn’t confirm this note was saved. Your note is still here. Try again: it won’t be added twice.";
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
  const key = idempotencyKeySchema.safeParse(formData.get("idempotencyKey"));
  const rawNote = formData.get("note");
  if (rawNote instanceof File || rawNote === null) return NOTE_REFUSED;

  const note = rawNote.trim();
  if (note.length === 0 || note.length > 2000) return NOTE_REFUSED;
  if (requestId instanceof File || requestId === null || requestId.trim().length === 0) {
    return NOTE_REFUSED;
  }

  const saved = await addNote(session, {
    requestId,
    note,
    // The box keeps its key until a note is confirmed, so sending it again never adds it twice.
    ...(key.success ? { idempotencyKey: key.data } : {}),
  });
  if (!saved) return { ok: false, code: "unavailable", message: NOTE_WRITE_ERROR };

  revalidatePath("/admin");
  return { ok: true, message: "Note added." };
}

type ReadFullRecordResult =
  | { readonly ok: true; readonly record: FullRecord }
  | { readonly ok: false; readonly code: "not_found" | "unavailable" };

export async function readFullRecord(requestId: string): Promise<ReadFullRecordResult> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const id = requestIdSchema.safeParse(requestId);
  if (!id.success) return { ok: false, code: "unavailable" };
  try {
    const record = await readRecord(session, id.data);
    return record === null ? { ok: false, code: "not_found" } : { ok: true, record };
  } catch {
    console.error("[requests] full record read failed");
    return { ok: false, code: "unavailable" };
  }
}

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

type WeekRecordLineResult =
  | { readonly ok: true; readonly line: HomeLine }
  | { readonly ok: false; readonly code: "not_found" | "unavailable" };

/** The line the full-record sheet opens with for an appointment's request,
   built the way Home builds its rows. The id may come from the address
   (`?request=`), so anything that isn't one is no record. */
export async function readWeekRecordLine(requestId: string): Promise<WeekRecordLineResult> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  if (!z.uuid().safeParse(requestId).success) return { ok: false, code: "not_found" };
  try {
    const line = await readHomeLine(session, requestId, new Date());
    return line === null ? { ok: false, code: "not_found" } : { ok: true, line };
  } catch {
    return { ok: false, code: "unavailable" };
  }
}
