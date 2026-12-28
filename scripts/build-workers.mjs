/* Bundles the workers that run beside the portal, each into one file with everything it needs:

     npm run build:workers              writes build/workers/<worker>/index.mjs
     npm run build:workers -- <folder>  writes there instead

   A function in AWS runs `index.handler` of one of these folders on Node 24, and reads its secrets
   when it starts (workers/settings.ts). */
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

/** What none of a worker's code may bring in, because it does not hold it or has no use for it. */
export const WORKERS = {
  routine: [/^node_modules\/(?:next|react|react-dom)\//u, /^workers\/account-admin\//u],
  "account-admin": [/^node_modules\/(?:next|react|react-dom)\//u],
  // Nothing about patients is within reach of the one worker that talks to the internet.
  "github-bridge": [
    /^node_modules\/(?:next|react|react-dom|@medplum|@aws-sdk)\//u,
    /^src\/platform\/(?:medplum|store|session|email)\//u,
  ],
};

/** Next.js supplies `server-only` itself. A worker is a server and nothing else. */
const serverOnly = {
  name: "server-only",
  setup({ onResolve, onLoad }) {
    onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
    onLoad({ filter: /./, namespace: "empty" }, () => ({ contents: "" }));
  },
};

/** Some packages still ask for Node's own modules with `require`, which a module does not have. */
const REQUIRE =
  'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);';

export async function buildWorkers(folder = join(root, "build", "workers")) {
  await Promise.all(
    Object.entries(WORKERS).map(async ([worker, forbidden]) => {
      const { metafile } = await build({
        absWorkingDir: root,
        entryPoints: [`workers/${worker}/handler.ts`],
        outfile: join(folder, worker, "index.mjs"),
        bundle: true,
        platform: "node",
        target: "node24",
        format: "esm",
        plugins: [serverOnly],
        banner: { js: REQUIRE },
        legalComments: "none",
        metafile: true,
        logLevel: "warning",
      });
      const strays = Object.keys(metafile.inputs).filter((input) =>
        forbidden.some((pattern) => pattern.test(input)),
      );
      if (strays.length > 0) {
        throw new Error(`The ${worker} worker must not contain ${strays.slice(0, 5).join(", ")}`);
      }
    }),
  );
  return Object.keys(WORKERS).map((worker) => join(folder, worker, "index.mjs"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder] = process.argv.slice(2);
  for (const file of await buildWorkers(folder === undefined ? undefined : resolve(folder))) {
    console.log(file);
  }
}
