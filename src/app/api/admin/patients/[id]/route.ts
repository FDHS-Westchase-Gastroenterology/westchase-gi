import { PortalAuthorizationError, requireRole } from "@/lib/portal/auth/auth";
import {
  portalErrorResponse,
  portalFailureResponse,
  portalOutcomeResponse,
} from "@/lib/portal/infrastructure/command-route";
import { serviceClient } from "@/lib/portal/infrastructure/server";
import { patientReadInputSchema } from "@/lib/portal/patients/contracts";
import { patientFailureStatus } from "@/lib/portal/patients/http";
import { readPatient } from "@/lib/portal/patients/reads";

export async function GET(
  request: Request,
  context: Readonly<{ params: Promise<Readonly<{ id: string }>> }>,
) {
  try {
    const staff = await requireRole("staff", { unauthenticated: "throw" });
    const { id } = await context.params;
    const query = new URL(request.url).searchParams;
    const before = query.get("historyBefore");
    const parsed = patientReadInputSchema.safeParse({
      patientId: id,
      historyBefore: before === null ? null : Number(before),
      linksAfter: query.get("linksAfter"),
    });
    if (!parsed.success) return portalFailureResponse("invalid_command");
    const outcome = await readPatient(serviceClient(), staff.id, parsed.data);
    return portalOutcomeResponse(outcome, patientFailureStatus);
  } catch (error) {
    return portalErrorResponse(error instanceof PortalAuthorizationError ? error : null);
  }
}
