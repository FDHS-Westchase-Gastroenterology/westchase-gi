import { registerHooks } from "node:module";

/* One visitor's browser, as `next/headers` shows it to the server. Import this module first and
   the code under test afterwards with `await import(...)`, so that it gets this browser and not
   the live request Next.js would need. */

export interface Browser {
  readonly cookies: Map<string, string>;
  /** Request headers, lower-cased names. */
  readonly headers: Map<string, string>;
}

export const browser: Browser = { cookies: new Map(), headers: new Map() };

Object.assign(globalThis, {
  testCookies: {
    get(name: string) {
      const value = browser.cookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set(name: string, value: string, { maxAge }: Readonly<{ maxAge?: number }> = {}) {
      if (maxAge === 0) browser.cookies.delete(name);
      else browser.cookies.set(name, value);
    },
  },
  testHeaders: () => new Headers([...browser.headers]),
});

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === "next/headers"
      ? {
          url: `data:text/javascript,${encodeURIComponent(
            "export const cookies = async () => globalThis.testCookies; export const headers = async () => globalThis.testHeaders();",
          )}`,
          shortCircuit: true,
        }
      : nextResolve(specifier, context),
});

/** Closes the browser: a fresh one remembers nothing. */
export function forgetBrowser(): void {
  browser.cookies.clear();
  browser.headers.clear();
}
