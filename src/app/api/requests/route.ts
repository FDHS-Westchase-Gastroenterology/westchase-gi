import { processIntake } from "@/lib/portal/requests/intake/intake";
import { jsonSchema } from "@/platform/json";
import type { Json } from "@/platform/json";

export const runtime = "nodejs";

export async function POST(request: Request) {
  // Opening line repeated in the telemetry route. jscpd:ignore-start
  let input: Json | null = null;
  // End of the repeat. jscpd:ignore-end

  try {
    const parsed = jsonSchema.safeParse(await request.json());
    input = parsed.success ? parsed.data : null;
  } catch {
    // Malformed or missing JSON is handled by the pinned Zod contract.
  }

  const result = await processIntake(input, request.headers);

  return Response.json(result.response, {
    status: result.status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
