import type { Json } from "@/platform/json";
import { jsonSchema } from "@/platform/json";

import { listen } from "../../medplum/local/listen";
import { onlyFictionalAws } from "./aws";

/* AWS Lambda as the portal reaches it: one function on a port of this computer. */

export interface TestFunction {
  readonly close: () => Promise<void>;
}

/** Runs `handler` wherever the portal invokes the function `name`, until it is closed. */
export async function openFunction(
  name: string,
  handler: (event: Json) => Promise<Json>,
): Promise<TestFunction> {
  onlyFictionalAws();
  const { url, close } = await listen(0, async (request) => {
    if (new URL(request.url).pathname !== `/2015-03-31/functions/${name}/invocations`) {
      return new Response(null, { status: 404 });
    }
    try {
      return Response.json(await handler(jsonSchema.parse(await request.json())));
    } catch {
      return Response.json(
        { errorMessage: "no" },
        { headers: { "x-amz-function-error": "Unhandled" } },
      );
    }
  });
  process.env.AWS_ENDPOINT_URL_LAMBDA = url.slice(0, -1);
  return { close };
}
