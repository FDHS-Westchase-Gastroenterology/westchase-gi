"use server";

import { revalidatePath } from "next/cache";

import { requireRole } from "@/lib/portal/auth/auth";
import { serviceClient } from "@/lib/portal/infrastructure/server";
import type { FollowUpChoice } from "@/lib/portal/requests/business-time";
import type { RequestCommandInput } from "@/lib/portal/requests/workflow/command-intent";
import { executeRequestCommand } from "@/lib/portal/requests/workflow/commands";
import { contactCompletionInputSchema } from "@/lib/portal/requests/workflow/contact-completion";
import type { ContactCompletionInput } from "@/lib/portal/requests/workflow/contact-completion";
import type {
  ManualClosureReason,
  CommandOutcome,
  ContactOutcome,
} from "@/lib/portal/requests/workflow/contracts";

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
