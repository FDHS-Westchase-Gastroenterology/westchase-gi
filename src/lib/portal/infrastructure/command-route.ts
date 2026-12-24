import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";

import { PortalAuthorizationError, requireRole } from "@/lib/portal/auth/auth";
import type { StaffRole } from "@/lib/portal/contracts";

import { COMMON_FAILURE_STATUSES } from "./failure-status";
import type { CommonFailureCode } from "./failure-status";
import { isPrivateRequestOrigin, PRIVATE_API_HEADERS, readPrivateJson } from "./private-json";
import { serviceClient } from "./server";

/* The private `/api/admin/**` interfaces answer alike: same-origin only, an onboarded staff
   session, a bounded JSON body checked against the feature's contract, and `{ ok, code }` under
   the private headers for every failure. */

type PortalOutcome<Code extends string> =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: Code };

/** A failure the route itself found, before or instead of the service's own answer. */
export function portalFailureResponse(code: CommonFailureCode): Response {
  return Response.json(
    { ok: false, code },
    { status: COMMON_FAILURE_STATUSES[code], headers: PRIVATE_API_HEADERS },
  );
}

/** The service's answer, whole, under the status its failure code maps to. */
export function portalOutcomeResponse<Code extends string>(
  outcome: PortalOutcome<Code>,
  statusForCode: (code: Code) => number,
): Response {
  return Response.json(outcome, {
    status: outcome.ok ? 200 : statusForCode(outcome.code),
    headers: PRIVATE_API_HEADERS,
  });
}

/** What a caught error answers: a refused session is 401 or 403, and anything else (`null`) is 503. */
export function portalErrorResponse(refusal: PortalAuthorizationError | null): Response {
  if (refusal === null) return portalFailureResponse("unavailable");
  return portalFailureResponse(refusal.status === 401 ? "unauthorized" : "forbidden");
}

/** The `POST` handler of one private command interface. `authorize` is replaced only by tests. */
export function createPortalCommandRoute<Input, Code extends string>(
  {
    role,
    schema,
    execute,
    statusForCode,
    maxBytes,
    invalidCode,
  }: Readonly<{
    role: StaffRole;
    schema: z.ZodType<Input>;
    execute: (db: SupabaseClient, actorId: string, input: Input) => Promise<PortalOutcome<Code>>;
    statusForCode: (code: Code) => number;
    /** The largest body accepted; `readPrivateJson` sets the default. */
    maxBytes?: number;
    /** The code for a body that is not JSON, is too large, or breaks the contract. */
    invalidCode: "invalid_command" | "invalid_query";
  }>,
  authorize: typeof requireRole = requireRole,
): (request: Request) => Promise<Response> {
  return async function POST(request) {
    if (!isPrivateRequestOrigin(request)) return portalFailureResponse("forbidden");
    try {
      const staff = await authorize(role, { unauthenticated: "throw" });
      const parsed = schema.safeParse(await readPrivateJson(request, maxBytes));
      if (!parsed.success) return portalFailureResponse(invalidCode);
      const outcome = await execute(serviceClient(), staff.id, parsed.data);
      return portalOutcomeResponse(outcome, statusForCode);
    } catch (error) {
      return portalErrorResponse(error instanceof PortalAuthorizationError ? error : null);
    }
  };
}
