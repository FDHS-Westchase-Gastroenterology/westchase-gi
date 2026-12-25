import "server-only";

import { z } from "zod";

import type { staffRequestInputSchema } from "@/domains/requests/contract/intake";
import { attempt } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";
import type { Actor } from "@/platform/session/auth";

type StaffRequestInput = z.output<typeof staffRequestInputSchema>;

export type StaffRequestOutcome =
  | { readonly ok: true; readonly requestId: string }
  | { readonly ok: false; readonly code: "conflict" | "unavailable" };

/**
 * Adds a request staff took by phone or in person. The key makes a retry safe: the same key with
 * the same details answers with the first request, and with different ones is a `conflict`.
 */
export async function createRequest(
  actor: Actor,
  { idempotencyKey, request }: Readonly<{ idempotencyKey: string; request: StaffRequestInput }>,
  db?: CallConnection,
): Promise<StaffRequestOutcome> {
  const created = await attempt(
    "portal_create_staff_request",
    {
      p_actor_email: actor.email.trim().toLowerCase(),
      p_idempotency_key: idempotencyKey,
      p_request: {
        name: request.name,
        phone: request.phone,
        email: request.email === "" ? null : request.email,
        location: request.location,
        preferred_time: request.time,
        message: request.message === undefined || request.message === "" ? null : request.message,
      },
    },
    z.uuid(),
    db,
  );
  if (created.ok) return { ok: true, requestId: created.value };
  return { ok: false, code: created.sqlstate === "23505" ? "conflict" : "unavailable" };
}
