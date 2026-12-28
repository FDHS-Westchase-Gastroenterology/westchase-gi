import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";

/* Puts something that answers requests on a port of this computer, where only this computer can
   reach it. */

export interface Listener {
  readonly url: string;
  readonly close: () => Promise<void>;
}

const BODILESS = new Set(["GET", "HEAD"]);

async function bodyOf(incoming: IncomingMessage): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of incoming) if (chunk instanceof Uint8Array) chunks.push(chunk);
  return Uint8Array.from(Buffer.concat(chunks));
}

async function requestOf(incoming: IncomingMessage, base: string): Promise<Request> {
  const method = incoming.method ?? "GET";
  const headers = Object.entries(incoming.headers).map(([name, value]): [string, string] => [
    name,
    String(value),
  ]);
  return new Request(new URL(incoming.url ?? "/", base), {
    method,
    headers,
    ...(BODILESS.has(method) ? {} : { body: await bodyOf(incoming) }),
  });
}

/** Listens until it is closed. Port 0 takes any that is free. */
export async function listen(
  port: number,
  answer: (request: Request) => Promise<Response>,
): Promise<Listener> {
  let url = "";
  const server = createServer((incoming, outgoing) => {
    void (async () => {
      try {
        const response = await answer(await requestOf(incoming, url));
        outgoing.writeHead(response.status, Object.fromEntries(response.headers));
        outgoing.end(Buffer.from(await response.arrayBuffer()));
      } catch {
        // Whoever asked gets no answer, as from a server that went away.
        outgoing.destroy();
      }
    })();
  });
  /* Callers keep their connections. A long import in this process would let one time out just as it
     is used again. */
  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("There is no port");
  url = `http://127.0.0.1:${address.port}/`;
  return {
    url,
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
