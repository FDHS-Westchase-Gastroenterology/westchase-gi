import { posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

/* Where a file lives under `src/` says what it may import, so the folder tree
   is the architecture (ARCHITECTURE.md). Imports run one way:

     app -> site | portal/screens -> portal/parts -> domains -> platform

   `design` serves every interface layer and imports none of them. The three
   tables below are the whole policy: a new folder or a new dependency between
   two domains is a change here, reviewed as one. */

/** What each interface part may import from its siblings. */
const PART_IMPORTS: ReadonlyMap<string, readonly string[]> = new Map([
  ["request-record", ["booking", "request-filters"]],
  ["print-requests", ["request-record", "request-filters", "shell"]],
]);

/** What each domain may import from the others. A domain missing here is not one yet. */
const DOMAIN_IMPORTS: ReadonlyMap<string, readonly string[]> = new Map([
  ["practice", []],
  ["activity", []],
  ["clinical", []],
  ["releases", []],
  ["billing", []],
  ["telemetry", ["practice"]],
  ["staff", ["activity"]],
  ["notifications", ["activity"]],
  ["website", ["activity"]],
  ["requests", ["practice", "staff", "notifications"]],
  ["scheduling", ["practice", "requests"]],
  ["patients", ["requests", "scheduling", "clinical", "staff"]],
  ["booking", ["practice", "patients", "scheduling"]],
]);

/** The files Next.js gives a meaning to; nothing else belongs among the web addresses. */
const ROUTE_FILE =
  /^(?:page|layout|loading|error|not-found|route|robots|sitemap|default|template)\.[jt]sx?$/;

type Layer = "app" | "proxy" | "site" | "screens" | "parts" | "domains" | "platform" | "design";

interface Place {
  readonly layer: Layer;
  /** The screen, part or domain; empty for a layer that has none. */
  readonly name: string;
}

/** The layers each layer may import from, besides itself. */
const LATER_LAYERS: Readonly<Record<Layer, readonly Layer[]>> = {
  proxy: ["domains", "platform"],
  app: ["site", "screens", "parts", "domains", "platform", "design"],
  site: ["parts", "domains", "platform", "design"],
  screens: ["parts", "domains", "platform", "design"],
  parts: ["domains", "platform", "design"],
  domains: ["platform"],
  platform: [],
  design: [],
};

const LAYER_FOLDERS: Readonly<Record<Layer, string>> = {
  proxy: "src/proxy.ts",
  app: "src/app",
  site: "src/site",
  screens: "src/portal/screens",
  parts: "src/portal/parts",
  domains: "src/domains",
  platform: "src/platform",
  design: "src/design",
};

/** Reads a repository path as a place in the architecture; null when `src/` has no such place. */
function placeOf(path: string): Place | null {
  const [, first = "", second = "", third = "", fourth = ""] = path.split("/");
  if (/^proxy(?:\.ts)?$/.test(first) && second === "") return { layer: "proxy", name: "" };
  if (second === "") return null;
  if (first === "app" || first === "site" || first === "platform" || first === "design") {
    return { layer: first, name: "" };
  }
  if (first === "domains") {
    return DOMAIN_IMPORTS.has(second) && third !== "" ? { layer: "domains", name: second } : null;
  }
  if (first === "portal" && (second === "screens" || second === "parts")) {
    return third !== "" && fourth !== "" ? { layer: second, name: third } : null;
  }
  return null;
}

/** The repository path a specifier names, or null for a package. */
function pathOf(specifier: string, importer: string): string | null {
  if (specifier.startsWith("@/")) return posix.normalize(`src/${specifier.slice(2)}`);
  if (/^\.{1,2}(?:\/|$)/.test(specifier)) {
    return posix.normalize(posix.join(posix.dirname(importer), specifier));
  }
  return null;
}

const DATABASE = /^src\/platform\/database(?:\/|$)/;
const DATABASE_READERS = /^src\/(?:domains\/[^/]+\/server|platform\/(?:database|session))\//;

interface Violation {
  readonly messageId:
    | "database"
    | "supabase"
    | "layer"
    | "screen"
    | "part"
    | "domain"
    | "homeless"
    | "routeFile";
  readonly data: Readonly<Record<string, string>>;
}

/** The boundary one import crosses, or null when it is allowed. */
function importViolation(importer: string, specifier: string): Violation | null {
  if (specifier === "@supabase" || specifier.startsWith("@supabase/")) {
    const allowed = importer.startsWith("src/platform/") || importer === "src/proxy.ts";
    return allowed ? null : { messageId: "supabase", data: { specifier } };
  }
  const target = pathOf(specifier, importer);
  const from = placeOf(importer);
  if (target === null || from === null || !target.startsWith("src/")) return null;
  const to = placeOf(target);
  if (to === null) return { messageId: "homeless", data: { path: target } };

  if (DATABASE.test(target) && !DATABASE_READERS.test(importer)) {
    return { messageId: "database", data: { target } };
  }
  if (from.layer !== to.layer) {
    if (LATER_LAYERS[from.layer].includes(to.layer)) return null;
    const later = LATER_LAYERS[from.layer].map((layer) => LAYER_FOLDERS[layer]);
    return {
      messageId: "layer",
      data: {
        from: LAYER_FOLDERS[from.layer],
        to: LAYER_FOLDERS[to.layer],
        allowed: later.length === 0 ? "no other layer" : later.join(", "),
      },
    };
  }
  // The linter never opens a stylesheet, so a misplaced one is caught where it is imported.
  if (to.layer === "app" && target.endsWith(".css") && target !== "src/app/globals.css") {
    return { messageId: "routeFile", data: { file: posix.basename(target) } };
  }
  if (from.name === to.name) return null;
  if (from.layer === "screens") {
    return { messageId: "screen", data: { from: from.name, to: to.name } };
  }
  const table = from.layer === "parts" ? PART_IMPORTS : DOMAIN_IMPORTS;
  const allowed = table.get(from.name) ?? [];
  if (allowed.includes(to.name)) return null;
  return {
    messageId: from.layer === "parts" ? "part" : "domain",
    data: { from: from.name, to: to.name, allowed: allowed.join(", ") || "none of them" },
  };
}

/** The specifier of an import whose text is known, or null. */
function literalText(node: ESTree.Node): string | null {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

/* Repository paths are measured from this file rather than from the working
   directory, so the rule behaves the same from any cwd. */
const REPOSITORY_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

export const architectureBoundariesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep every module in its layer: imports run app -> site | portal/screens -> portal/parts -> domains -> platform.",
    },
    messages: {
      layer:
        "{{from}} cannot import from {{to}}. Imports run one way (ARCHITECTURE.md); from here they may reach: {{allowed}}.",
      screen:
        "The {{from}} screen imports the {{to}} screen. Move what both use to src/portal/parts/.",
      part: "The {{from}} part cannot import the {{to}} part. Of its siblings it may import: {{allowed}}.",
      domain:
        "The {{from}} domain cannot import the {{to}} domain. Of the other domains it may import: {{allowed}}.",
      database:
        "Only src/domains/*/server/ and src/platform/session/ reach {{target}}. Call a domain function instead.",
      supabase:
        "{{specifier}} is imported only inside src/platform/ and src/proxy.ts. Use the platform module that wraps it.",
      homeless:
        "{{path}} is in no layer. Files under src/ live in app/, site/, portal/screens/<screen>/, portal/parts/<part>/, domains/<domain>/, platform/ or design/.",
      routeFile:
        "src/app/ holds only Next.js route files and globals.css. Move {{file}} to the screen, part or site folder that owns it.",
      interfaceFile:
        "{{file}} is interface code. src/domains/ and src/platform/ hold rules, data and plumbing: no .tsx files.",
      useClient:
        '"use client" marks interface code, which src/domains/ and src/platform/ never hold. A module both sides import needs no directive.',
      useServer:
        '"use server" appears only inside src/domains/. Add the action to the domain that owns the change.',
    },
    schema: [],
  },
  createOnce(context) {
    let file = "";

    const checkImport = (node: ESTree.Node, source: ESTree.Node | null) => {
      if (!file.startsWith("src/") || source === null) return;
      const specifier = literalText(source);
      if (specifier === null) return;
      const violation = importViolation(file, specifier);
      if (violation !== null) context.report({ node, ...violation });
    };

    return {
      Program(node) {
        file = relative(REPOSITORY_ROOT, context.filename).split(sep).join("/");
        if (!file.startsWith("src/")) return;
        const name = posix.basename(file);
        const place = placeOf(file);
        if (place === null) context.report({ node, messageId: "homeless", data: { path: file } });
        if (place?.layer === "app" && !ROUTE_FILE.test(name)) {
          context.report({ node, messageId: "routeFile", data: { file: name } });
        }
        if (/^src\/(?:domains|platform)\//.test(file) && /\.[jt]sx$/.test(name)) {
          context.report({ node, messageId: "interfaceFile", data: { file: name } });
        }
      },
      ExpressionStatement(node) {
        if (!("directive" in node)) return;
        if (node.directive === "use client" && /^src\/(?:domains|platform)\//.test(file)) {
          context.report({ node, messageId: "useClient" });
        }
        if (
          node.directive === "use server" &&
          file.startsWith("src/") &&
          !file.startsWith("src/domains/")
        ) {
          context.report({ node, messageId: "useServer" });
        }
      },
      ImportDeclaration(node) {
        checkImport(node, node.source);
      },
      ExportNamedDeclaration(node) {
        checkImport(node, node.source);
      },
      ExportAllDeclaration(node) {
        checkImport(node, node.source);
      },
      ImportExpression(node) {
        checkImport(node, node.source);
      },
      TSImportType(node) {
        checkImport(node, node.source);
      },
    };
  },
});
