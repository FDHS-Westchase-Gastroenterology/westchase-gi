/* Node loader for this repository's TypeScript modules.

   Registered by the unit tests, `npm run dev`, `npm run medplum` and `npm run demo:data`
   (`node --import ./test/register.mjs`), so a script can `import` a product
   module exactly the way the app does:
   `@/` resolves to `src/`, extensionless relative imports resolve to `.ts`,
   an extensionless `next/*` import resolves to its `.js`, as `next` declares no
   package exports, the `server-only` / `client-only` markers become empty modules, and JSON
   modules get the import attribute the bundler adds for them. Node strips
   the types itself; nothing here transpiles. */
import { register } from "node:module";
import { pathToFileURL } from "node:url";

const srcRoot = new URL("../src/", import.meta.url).href;

register(
  `data:text/javascript,${encodeURIComponent(`
    const srcRoot = ${JSON.stringify(srcRoot)};
    const empty = { url: "data:text/javascript,export%20{}", shortCircuit: true };
    export async function resolve(specifier, context, nextResolve) {
      if (specifier === "server-only" || specifier === "client-only") return empty;
      if (/^next\\/[a-z-]+$/.test(specifier)) return nextResolve(specifier + ".js", context);
      if (specifier.startsWith("@/")) specifier = srcRoot + specifier.slice(2);
      if (specifier.endsWith(".json")) {
        const resolved = await nextResolve(specifier, context);
        return { ...resolved, importAttributes: { type: "json" } };
      }
      const relative =
        specifier.startsWith("./") || specifier.startsWith("../") || specifier.startsWith("file:");
      if (relative && !/\\.(?:[cm]?[jt]sx?|json)$/.test(specifier)) {
        // A .ts module, then a directory barrel, then the default resolution.
        for (const suffix of [".ts", "/index.ts"]) {
          try {
            return await nextResolve(specifier + suffix, context);
          } catch {
            // Not this shape; try the next.
          }
        }
      }
      return nextResolve(specifier, context);
    }
  `)}`,
  pathToFileURL("./"),
);
