import { jsonSchema } from "@/lib/json";
import type { Json } from "@/lib/json";
import { processIntake } from "@/lib/portal/requests/intake/intake";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let input: Json | null = null;

  // Repeated by design. jscpd:ignore-start
  try {
    const parsed = jsonSchema.safeParse(await request.json());
    input = parsed.success ? parsed.data : null;
  } catch {
    // Malformed or missing JSON is handled by the pinned Zod contract.
  }
  // End of the repeated block. jscpd:ignore-end

  const result = await processIntake(input, request.headers);

  return Response.json(result.response, {
    status: result.status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
