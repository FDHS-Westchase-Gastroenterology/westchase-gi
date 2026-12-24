import { PortalAuthorizationError, requireRole } from "@/lib/portal/auth/auth";
import {
  isPrivateRequestOrigin,
  PRIVATE_API_HEADERS,
  readPrivateJson,
} from "@/lib/portal/infrastructure/private-json";
import { serviceClient } from "@/lib/portal/infrastructure/server";
import { requestWorklistInputSchema } from "@/lib/portal/requests/worklist/contracts";
import { readRequestWorklist } from "@/lib/portal/requests/worklist/service";

const failureStatuses = {
  invalid_query: 400,
  unauthorized: 401,
  forbidden: 403,
  unavailable: 503,
} as const;

export async function POST(request: Request) {
  if (!isPrivateRequestOrigin(request))
    return Response.json(
      { ok: false, code: "forbidden" },
      { status: 403, headers: PRIVATE_API_HEADERS },
    );
  try {
    // Staff check repeated across the private routes. jscpd:ignore-start
    const staff = await requireRole("staff", { unauthenticated: "throw" });
    // End of the repeat. jscpd:ignore-end
    const input = requestWorklistInputSchema.safeParse(await readPrivateJson(request));
    if (!input.success)
      return Response.json(
        { ok: false, code: "invalid_query" },
        { status: 400, headers: PRIVATE_API_HEADERS },
      );
    const result = await readRequestWorklist(serviceClient(), staff.id, input.data);
    return Response.json(result, {
      status: result.ok ? 200 : failureStatuses[result.code],
      headers: PRIVATE_API_HEADERS,
    });
  } catch (error) {
    const status = error instanceof PortalAuthorizationError ? error.status : 503;
    const code = status === 401 ? "unauthorized" : status === 403 ? "forbidden" : "unavailable";
    return Response.json({ ok: false, code }, { status, headers: PRIVATE_API_HEADERS });
  }
}
