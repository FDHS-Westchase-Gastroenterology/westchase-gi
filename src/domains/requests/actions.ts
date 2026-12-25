"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { fetchStaffNameMap } from "@/domains/staff/server/staff-identity";
import { serviceClient } from "@/platform/database/service-client";
import { requireRole } from "@/platform/session/auth";
import type { FollowUpChoice } from "@/platform/time/business-time";

import type { RequestCommandInput } from "./contract/command-intent";
import { contactCompletionInputSchema } from "./contract/contact-completion";
import type { ContactCompletionInput } from "./contract/contact-completion";
import type { HomeLine } from "./contract/home-line";
import { INTAKE_FIELDS, staffRequestInputSchema } from "./contract/intake";
import type {
  CreateStaffRequestActionState,
  IntakeField,
  StaffRequestDraft,
} from "./contract/intake";
import { requestIdSchema } from "./contract/record";
import type { FullRecord } from "./contract/record";
import type { CommandOutcome, ContactOutcome, ManualClosureReason } from "./contract/workflow";
import { executeRequestCommand } from "./server/commands";
import { lineFor } from "./server/home-line-for";
import { fetchWorkedRow } from "./server/queue";
import { fetchFullRecord } from "./server/record-reads";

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
  const result = await executeRequestCommand(serviceClient(), {
    ...input,
    actorEmail: session.email,
  });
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

export type AddRequestNoteState =
  | { status: "idle" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

const NOTE_WRITE_ERROR =
  "We couldn’t confirm this note was saved. Your note is still here. Check the notes before trying again.";

export async function addRequestNote(
  _state: Readonly<AddRequestNoteState>,
  formData: FormData,
): Promise<AddRequestNoteState> {
  const session = await requireRole("staff");

  const requestId = formData.get("requestId");
  const rawNote = formData.get("note");
  if (rawNote instanceof File || rawNote === null) {
    return { status: "error", message: NOTE_WRITE_ERROR };
  }

  const note = rawNote.trim();
  if (note.length === 0 || note.length > 2000) {
    return { status: "error", message: NOTE_WRITE_ERROR };
  }

  if (requestId instanceof File || requestId === null || requestId.trim().length === 0) {
    return { status: "error", message: NOTE_WRITE_ERROR };
  }

  const { error } = await serviceClient().rpc("portal_add_request_note", {
    p_actor_email: session.email,
    p_request_id: requestId,
    p_note: note,
    p_note_length: note.length,
  });
  if (error) {
    return { status: "error", message: NOTE_WRITE_ERROR };
  }

  revalidatePath("/admin");
  return { status: "success", message: "Note added." };
}

export async function readFullRecord(requestId: string): Promise<FullRecord | null> {
  await requireRole("staff", { unauthenticated: "throw" });
  return fetchFullRecord(serviceClient(), requestIdSchema.parse(requestId));
}

const idempotencyKeySchema = z.uuid();
const createdRequestIdSchema = z.uuid();
const stringSchema = z.string();

export async function createStaffRequest(
  _previousState: Readonly<CreateStaffRequestActionState>,
  formData: FormData,
): Promise<CreateStaffRequestActionState> {
  const session = await requireRole("staff", { unauthenticated: "throw" });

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
      status: "error",
      code: "validation",
      values,
      idempotencyKey: idempotencyKey.success ? idempotencyKey.data : null,
      fieldErrors,
    };
  }

  const validatedIdempotencyKey = idempotencyKey.data;

  let result;
  try {
    result = await serviceClient().rpc("portal_create_staff_request", {
      p_actor_email: session.email.trim().toLowerCase(),
      p_idempotency_key: validatedIdempotencyKey,
      p_request: {
        name: input.data.name,
        phone: input.data.phone,
        email: input.data.email === "" ? null : input.data.email,
        location: input.data.location,
        preferred_time: input.data.time,
        message:
          input.data.message === undefined || input.data.message === "" ? null : input.data.message,
      },
    });
  } catch {
    return {
      status: "error",
      code: "unavailable",
      values,
      idempotencyKey: validatedIdempotencyKey,
    };
  }

  if (result.error) {
    return {
      status: "error",
      code: result.error.code === "23505" ? "conflict" : "unavailable",
      values,
      idempotencyKey: validatedIdempotencyKey,
    };
  }

  const requestId = createdRequestIdSchema.safeParse(result.data);
  if (!requestId.success) {
    return {
      status: "error",
      code: "unavailable",
      values,
      idempotencyKey: validatedIdempotencyKey,
    };
  }

  revalidatePath("/admin");
  return { status: "created", requestId: requestId.data, name: input.data.name };
}

/** The line the full-record sheet opens with for an appointment's request,
   built the way Home builds its rows; null when the request is gone or the
   read failed, and the card says so. The id may come from the address
   (`?request=`), so anything that isn't one is no record. */
export async function readWeekRecordLine(requestId: string): Promise<HomeLine | null> {
  await requireRole("staff", { unauthenticated: "throw" });
  if (!z.uuid().safeParse(requestId).success) return null;
  const db = serviceClient();
  const now = new Date();
  try {
    const [row, names] = await Promise.all([
      fetchWorkedRow(db, requestId, now),
      fetchStaffNameMap(db),
    ]);
    return row === null ? null : lineFor(row, now, names);
  } catch {
    return null;
  }
}
