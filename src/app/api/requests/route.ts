import { processIntake } from "@/domains/requests/server/intake";
import { readJsonBody } from "@/platform/json";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const result = await processIntake(await readJsonBody(request), request.headers);

  return Response.json(result.response, {
    status: result.status,
    headers: { "Cache-Control": "no-store" },
  });
}
