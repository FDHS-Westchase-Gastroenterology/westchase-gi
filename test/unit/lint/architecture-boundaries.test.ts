import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { basename, join, sep } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { RuleTester } from "oxlint/plugins-dev";

import { architectureBoundariesRule } from "../../../tools/oxlint/anti-slop/rules/architecture-boundaries";

/* The policy, written out a second time on purpose: the rule holds the tables
   the linter reads, and this file holds what the architecture says they are.
   Changing one without the other fails here. */

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

RuleTester.describe = (text, body) => {
  void describe(text, body);
};
RuleTester.it = (text, body) => {
  void it(text, body);
};

const tester = new RuleTester({
  cwd: ROOT,
  languageOptions: { sourceType: "module", parserOptions: { lang: "tsx" } },
});

interface Case {
  readonly name: string;
  readonly filename: string;
  readonly code: string;
}

interface Refusal extends Case {
  readonly errors: { messageId: string }[];
}

function inFile(file: string, code: string, name = `${file}: ${code}`): Case {
  return { name, filename: join(ROOT, file), code };
}

function importing(file: string, specifier: string): Case {
  return inFile(file, `import { thing } from "${specifier}";`, `${file} imports ${specifier}`);
}

function refused(test: Case, ...messageIds: string[]): Refusal {
  return { ...test, errors: messageIds.map((messageId) => ({ messageId })) };
}

function run(valid: readonly Case[], invalid: readonly Refusal[]): void {
  tester.run("architecture-boundaries", architectureBoundariesRule, {
    valid: [...valid],
    invalid: [...invalid],
  });
}

/** One importing file and one importable module for each layer. */
const LAYERS = {
  app: { file: "src/app/admin/(portal)/help/page.tsx", module: "@/app/admin/layout" },
  proxy: { file: "src/proxy.ts", module: "@/proxy" },
  site: { file: "src/site/components/hero.tsx", module: "@/site/content/services" },
  screens: {
    file: "src/portal/screens/home/home-loading.tsx",
    module: "@/portal/screens/home/staff-greeting",
  },
  parts: {
    file: "src/portal/parts/booking/time-picker.tsx",
    module: "@/portal/parts/booking/day-popover",
  },
  domains: { file: "src/domains/practice/contract.ts", module: "@/domains/practice/site" },
  platform: { file: "src/platform/time/dates.ts", module: "@/platform/json" },
  design: { file: "src/design/ui/button.tsx", module: "@/design/motion" },
} as const;

type LayerName = keyof typeof LAYERS;

const LAYER_NAMES: readonly LayerName[] = [
  "app",
  "proxy",
  "site",
  "screens",
  "parts",
  "domains",
  "platform",
  "design",
];

const MAY_REACH = new Map<LayerName, readonly LayerName[]>([
  ["app", ["app", "site", "screens", "parts", "domains", "platform", "design"]],
  ["proxy", ["proxy", "domains", "platform"]],
  ["site", ["site", "parts", "domains", "platform", "design"]],
  ["screens", ["screens", "parts", "domains", "platform", "design"]],
  ["parts", ["parts", "domains", "platform", "design"]],
  ["domains", ["domains", "platform"]],
  ["platform", ["platform"]],
  ["design", ["design"]],
]);

void describe("1. the layer order", () => {
  const pairs = LAYER_NAMES.flatMap((from) => LAYER_NAMES.map((to) => ({ from, to })));
  const testOf = ({ from, to }: (typeof pairs)[number]) =>
    importing(LAYERS[from].file, LAYERS[to].module);
  const allowed = ({ from, to }: (typeof pairs)[number]) =>
    (MAY_REACH.get(from) ?? []).includes(to);
  run(
    pairs.filter(allowed).map(testOf),
    pairs.filter((pair) => !allowed(pair)).map((pair) => refused(testOf(pair), "layer")),
  );
});

void describe("1. every way to write an import", () => {
  const file = LAYERS.platform.file;
  run(
    [
      inFile(file, 'import { clock } from "./clock";'),
      inFile(file, 'import { z } from "zod";'),
      inFile(file, 'import "server-only";'),
      inFile(file, "const load = async (name: string) => import(name);"),
      inFile("test/unit/anything.test.ts", 'import { thing } from "@/platform/database/client";'),
      inFile("scripts/anything.ts", 'import { createClient } from "@supabase/supabase-js";'),
    ],
    [
      refused(inFile(file, 'import type { Thing } from "@/domains/practice/site";'), "layer"),
      refused(inFile(file, 'import "@/portal/screens/home/home.css";'), "layer"),
      refused(inFile(file, 'import { thing } from "../../domains/practice/site";'), "layer"),
      refused(inFile(file, 'export { thing } from "@/domains/practice/site";'), "layer"),
      refused(inFile(file, 'export * from "@/domains/practice/site";'), "layer"),
      refused(inFile(file, 'const load = async () => import("@/domains/practice/site");'), "layer"),
      refused(inFile(file, "const load = async () => import(`@/domains/practice/site`);"), "layer"),
      refused(inFile(file, 'type Thing = import("@/domains/practice/site").Thing;'), "layer"),
    ],
  );
});

const PARTS = [
  "shell",
  "request-record",
  "booking",
  "request-filters",
  "add-request",
  "print-requests",
] as const;

const PART_MAY_IMPORT: ReadonlyMap<string, readonly string[]> = new Map([
  ["request-record", ["booking", "request-filters"]],
  ["print-requests", ["request-record", "request-filters", "shell"]],
]);

void describe("1. what one part may import from another", () => {
  const pairs = PARTS.flatMap((from) => PARTS.map((to) => ({ from, to })));
  const testOf = ({ from, to }: (typeof pairs)[number]) =>
    importing(`src/portal/parts/${from}/thing.tsx`, `@/portal/parts/${to}/other`);
  const allowed = ({ from, to }: (typeof pairs)[number]) =>
    from === to || (PART_MAY_IMPORT.get(from) ?? []).includes(to);
  run(
    pairs.filter(allowed).map(testOf),
    pairs.filter((pair) => !allowed(pair)).map((pair) => refused(testOf(pair), "part")),
  );
});

const DOMAIN_MAY_IMPORT = {
  practice: [],
  activity: [],
  clinical: [],
  releases: [],
  billing: [],
  telemetry: ["practice"],
  staff: ["activity"],
  notifications: ["activity"],
  website: ["activity"],
  requests: ["practice", "staff", "notifications"],
  scheduling: ["practice", "requests"],
  patients: ["requests", "scheduling", "clinical", "staff"],
  booking: ["practice", "patients", "scheduling"],
} as const;

void describe("1. what one domain may import from another", () => {
  const table: readonly (readonly [string, readonly string[]])[] =
    Object.entries(DOMAIN_MAY_IMPORT);
  const pairs = table.flatMap(([from, allowed]) =>
    table.map(([to]) => ({ from, to, fine: from === to || allowed.includes(to) })),
  );
  const testOf = ({ from, to }: (typeof pairs)[number]) =>
    importing(`src/domains/${from}/server/service.ts`, `@/domains/${to}/contract`);
  run(
    pairs.filter(({ fine }) => fine).map(testOf),
    pairs.filter(({ fine }) => !fine).map((pair) => refused(testOf(pair), "domain")),
  );
});

void describe("1. who reaches the database", () => {
  const client = "@/platform/database/client";
  run(
    [
      importing("src/domains/requests/server/service.ts", client),
      importing("src/domains/requests/server/reads/home.ts", client),
      importing("src/platform/session/auth.ts", client),
      importing("src/platform/database/call.ts", client),
      importing("src/platform/database/call.ts", "./client"),
    ],
    [
      refused(importing("src/domains/requests/actions.ts", client), "database"),
      refused(importing("src/domains/requests/contract.ts", client), "database"),
      refused(importing("src/domains/requests/contract/intake.ts", client), "database"),
      refused(importing("src/platform/email/send.ts", "../database/client"), "database"),
      refused(importing("src/app/admin/(portal)/audit/page.tsx", client), "database"),
      refused(importing("src/app/api/telemetry/route.ts", client), "database"),
      refused(importing("src/proxy.ts", client), "database"),
      refused(importing("src/site/components/hero.tsx", client), "database"),
      refused(importing("src/portal/screens/home/thing.ts", client), "database"),
      refused(importing("src/portal/parts/shell/thing.ts", client), "database"),
      refused(importing("src/design/ui/button.tsx", client), "database"),
    ],
  );
});

const SCREENS = ["home", "schedule", "settings", "activity", "help", "flyers", "sign-in"] as const;

void describe("2. no screen imports another", () => {
  const pairs = SCREENS.flatMap((from) => SCREENS.map((to) => ({ from, to })));
  const testOf = ({ from, to }: (typeof pairs)[number]) =>
    importing(`src/portal/screens/${from}/thing.tsx`, `@/portal/screens/${to}/other`);
  run(
    pairs.filter(({ from, to }) => from === to).map(testOf),
    pairs.filter(({ from, to }) => from !== to).map((pair) => refused(testOf(pair), "screen")),
  );
});

const ROUTE_FILES = [
  "page.tsx",
  "layout.tsx",
  "loading.tsx",
  "error.tsx",
  "not-found.tsx",
  "route.ts",
  "robots.ts",
  "sitemap.ts",
  "default.tsx",
  "template.tsx",
] as const;

void describe("3. src/app holds only route files and globals.css", () => {
  const code = "export const value = 1;";
  run(
    [
      ...ROUTE_FILES.map((name) => inFile(`src/app/admin/${name}`, code)),
      inFile("src/app/admin/layout.tsx", 'import "@/app/globals.css";'),
    ],
    [
      ...["ReviewHub.tsx", "actions.ts", "page-model.ts", "my-page.tsx", "use-form.ts"].map(
        (name) => refused(inFile(`src/app/admin/${name}`, code), "routeFile"),
      ),
      refused(inFile("src/app/admin/layout.tsx", 'import "./admin.css";'), "routeFile"),
    ],
  );

  void it("holds for the files a linter never opens", () => {
    const strays = readdirSync(join(ROOT, "src/app"), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
      .map((entry) => join(entry.parentPath, entry.name).slice(ROOT.length).split(sep).join("/"))
      .filter((file) => file !== "src/app/globals.css")
      .filter((file) => !ROUTE_FILES.some((name) => name === basename(file)));
    assert.deepEqual(strays, []);
  });
});

void describe("4. domains and platform hold no interface code", () => {
  const code = "export const value = 1;";
  const client = `"use client";\n${code}`;
  run(
    [
      inFile("src/domains/requests/contract.ts", code),
      inFile("src/platform/json.ts", code),
      inFile("src/portal/parts/shell/thing.tsx", client),
      inFile("src/portal/screens/home/thing.tsx", client),
      inFile("src/site/components/thing.tsx", client),
      inFile("src/design/ui/thing.tsx", client),
      inFile("src/app/admin/(portal)/error.tsx", client),
    ],
    [
      refused(inFile("src/domains/requests/card.tsx", code), "interfaceFile"),
      refused(inFile("src/platform/email/template.tsx", code), "interfaceFile"),
      refused(inFile("src/domains/requests/contract.ts", client), "useClient"),
      refused(inFile("src/platform/http/client.ts", client), "useClient"),
      refused(inFile("src/domains/requests/card.tsx", client), "interfaceFile", "useClient"),
    ],
  );
});

void describe('5. "use server" belongs to domains', () => {
  const wholeFile = '"use server";\nexport async function save() {}';
  const inline = 'export function Page() { async function save() { "use server"; } return save; }';
  run(
    [
      inFile("src/domains/requests/actions.ts", wholeFile),
      inFile("src/domains/staff/sign-in-actions.ts", wholeFile),
      inFile("src/app/admin/login/page.tsx", 'export const words = "use server";'),
    ],
    [
      "src/app/admin/login/page.tsx",
      "src/site/components/form.tsx",
      "src/portal/screens/home/thing.ts",
      "src/portal/parts/shell/thing.ts",
      "src/platform/session/auth.ts",
      "src/design/ui/button.tsx",
      "src/proxy.ts",
    ].flatMap((file) => [
      refused(inFile(file, wholeFile), "useServer"),
      refused(inFile(file, inline), "useServer"),
    ]),
  );
});

void describe("6. who imports Supabase", () => {
  const packages = ["@supabase/supabase-js", "@supabase/ssr"];
  run(
    ["src/platform/session/server-client.ts", "src/platform/database/client.ts", "src/proxy.ts"]
      .flatMap((file) => packages.map((name) => importing(file, name)))
      .concat(importing("src/domains/requests/actions.ts", "@supabase-tools/other")),
    [
      "src/domains/staff/server/service.ts",
      "src/domains/staff/actions.ts",
      "src/app/admin/auth/confirm/page.tsx",
      "src/site/components/hero.tsx",
      "src/portal/screens/sign-in/login-screen.tsx",
      "src/portal/parts/shell/thing.tsx",
      "src/design/ui/button.tsx",
    ].flatMap((file) => packages.map((name) => refused(importing(file, name), "supabase"))),
  );
});

void describe("every file under src has a layer", () => {
  const code = "export const value = 1;";
  run(
    [inFile("src/proxy.ts", code), inFile("src/portal/screens/help/help-screen.tsx", code)],
    [
      ...[
        "src/shared/helpers.ts",
        "src/widgets/button.tsx",
        "src/utils.ts",
        "src/portal/shared.ts",
        "src/portal/screens/thing.tsx",
        "src/portal/widgets/thing.tsx",
        "src/domains/insurance/contract.ts",
        "src/domains/contract.ts",
      ].map((file) => refused(inFile(file, code), "homeless")),
      refused(importing(LAYERS.screens.file, "@/shared/helpers"), "homeless"),
    ],
  );
});
