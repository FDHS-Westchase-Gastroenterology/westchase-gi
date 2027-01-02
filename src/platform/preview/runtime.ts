import "server-only";

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { z } from "zod";

import { isVercelPreview } from "./environment";

let settings: Record<string, string> | undefined;
let resolveScope: (() => object) | undefined;

/** No fallback to deployed credentials, even if a preview inherited them from the project. */
export function previewSettings(): Readonly<Record<string, string>> {
  if (!isVercelPreview()) throw new Error("Not a Vercel preview");
  settings ??= z
    .record(z.string(), z.string())
    .parse(JSON.parse(readFileSync(join(process.cwd(), "build/preview/settings.json"), "utf8")));
  return settings;
}

/** Registers a per-request scope provider so reads in one render share one storage check. */
export function registerPreviewRequestScope(provider: () => object): void {
  resolveScope = provider;
}

interface Router {
  answer: (request: Request, identity: string, requestScope?: object) => Promise<Response>;
}

const isRouter = (value: unknown): value is Router =>
  typeof value === "object" &&
  value !== null &&
  "answer" in value &&
  typeof value.answer === "function";

/** The bundle is made and traced only on preview builds. Never fall back to the network. */
export function previewFetch(identity: string): typeof fetch {
  return async (input, init) => {
    if (!isVercelPreview()) throw new Error("Not a Vercel preview");
    const url = pathToFileURL(join(process.cwd(), "build/preview/local/server.mjs"));
    // oxlint-disable-next-line capitalized-comments -- Next.js directive for a native Node import.
    const server: unknown = await import(/* turbopackIgnore: true */ url.href);
    if (!isRouter(server)) throw new Error("Missing preview router");
    return server.answer(new Request(input, init), identity, resolveScope?.());
  };
}
