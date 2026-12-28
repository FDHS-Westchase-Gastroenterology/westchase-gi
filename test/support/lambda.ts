import { createServer } from "node:http";

import type { Json } from "@/platform/json";
import { jsonSchema } from "@/platform/json";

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
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of request) if (chunk instanceof Uint8Array) chunks.push(chunk);
      if (request.url !== `/2015-03-31/functions/${name}/invocations`) {
        response.writeHead(404).end();
        return;
      }
      try {
        const event = jsonSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        response.end(JSON.stringify(await handler(event)));
      } catch {
        response.setHeader("x-amz-function-error", "Unhandled");
        response.end(JSON.stringify({ errorMessage: "no" }));
      }
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("No port");
  process.env.AWS_ENDPOINT_URL_LAMBDA = `http://127.0.0.1:${address.port}`;
  return {
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}
