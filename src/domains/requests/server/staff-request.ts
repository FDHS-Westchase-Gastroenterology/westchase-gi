import "server-only";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import type { staffRequestInputSchema } from "@/domains/requests/contract/intake";
import { answerCommand } from "@/platform/medplum/command";
import type { Actor } from "@/platform/session/auth";

import { addRequest } from "./request-intake";

type StaffRequestInput = z.output<typeof staffRequestInputSchema>;

const replySchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), requestId: z.string() }),
  z.object({ ok: z.literal(false), code: z.enum(["conflict", "pending", "unavailable"]) }),
]);

const STAFF_REQUEST_SIGNING = { label: "staff-request-command" } as const;

/**
 * Adds a request staff took by phone or in person. The key makes a retry safe: the same key with
 * the same details answers with the first request, and with different ones is a `conflict`. Nobody
 * is emailed about it: whoever took it already knows.
 */
export async function createRequest(
  actor: Actor,
  { idempotencyKey, request }: Readonly<{ idempotencyKey: string; request: StaffRequestInput }>,
): Promise<z.output<typeof replySchema>> {
  return answerCommand(
    {
      identity: "requests",
      family: "staff-request",
      actor: { kind: "staff", id: actor.id },
      key: idempotencyKey,
      intent: {
        signing: STAFF_REQUEST_SIGNING,
        fields: (sign) => ({
          actorId: actor.id,
          command: {
            kind: "create_request",
            name: sign(request.name),
            phone: sign(request.phone),
            email: sign(request.email),
            message: sign(request.message ?? ""),
            location: request.location,
            time: request.time,
          },
        }),
      },
      reply: replySchema,
      allow: (member) => member !== null,
      refusals: {
        forbidden: { ok: false, code: "unavailable" },
        conflict: { ok: false, code: "conflict" },
      },
      decide: async ({ tx, now }) => {
        const task = addRequest(
          tx,
          {
            ...request,
            locale: "en",
            sourcePath: "/admin/requests/new",
            takenBy: { id: actor.id },
          },
          now,
        );
        return Promise.resolve({
          answer: { ok: true as const, requestId: task },
          audit: {
            action: AUDIT_ACTIONS.REQUEST_CREATE,
            effect: "C" as const,
            about: [task],
            details: { origin: "staff" },
          },
        });
      },
    },
    { pending: { ok: false, code: "pending" }, unavailable: { ok: false, code: "unavailable" } },
  );
}
