import { connection } from "next/server";

import { readiness } from "@/platform/readiness";

/** Whether this deployment can do its work, in yes and no alone. */
export async function GET() {
  await connection();
  const found = await readiness();
  return Response.json(found, {
    status: found.ready ? 200 : 503,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
