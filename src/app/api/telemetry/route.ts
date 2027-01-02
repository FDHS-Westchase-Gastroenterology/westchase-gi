import { processTelemetry } from "@/domains/telemetry/server/telemetry";
import { readJsonBody } from "@/platform/json";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const result = await processTelemetry(await readJsonBody(request), request.headers);

  if (result.status === 204) {
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }

  const code =
    result.status === 400 ? "validation" : result.status === 429 ? "rate_limited" : "unavailable";

  return Response.json(
    { ok: false, code },
    { status: result.status, headers: { "Cache-Control": "no-store" } },
  );
}
