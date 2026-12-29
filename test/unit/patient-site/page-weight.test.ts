// Guards what every patient page downloads. The bundler ships whatever these
// Modules can reach, so one import in the wrong place costs every visitor.
import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";

import { BLOG_SLUGS, EDUCATION_SLUGS, PREP_SLUGS } from "@/domains/practice/manifest";
import { locales } from "@/domains/practice/site";
import { blogPosts } from "@/site/content/blog";
import { educationTopics } from "@/site/content/education";
import { prepDocs } from "@/site/content/preps";
import { notFoundCopy } from "@/site/localization/not-found-copy";

const root = resolve(import.meta.dirname, "../../..");
const source = (file: string) => readFileSync(join(root, file), "utf8");
const isClient = (text: string) => /^\s*["']use client["']/.test(text);

function resolveImport(specifier: string, from: string): string | null {
  const base = specifier.startsWith("@/")
    ? join(root, "src", specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(root, dirname(from), specifier)
      : null;
  if (base === null) return null;
  const found = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find(
    (path) => existsSync(path) && statSync(path).isFile(),
  );
  return found === undefined ? null : relative(root, found);
}

/** Every module bundled with `entry`. Only a Client Component's `import()` splits off. */
function bundledWith(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  if (!/\.[jt]sx?$/.test(entry)) return seen;
  const text = source(entry);
  const imports = [
    ...text.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^;"']*?\sfrom\s+)?["']([^"']+)["']/gm),
    ...(isClient(text) ? [] : text.matchAll(/\bimport\(\s*["']([^"']+)["']/g)),
  ];
  for (const [, specifier = ""] of imports) {
    const file = resolveImport(specifier, entry);
    if (file !== null) bundledWith(file, seen);
  }
  return seen;
}

const scriptFonts = ["vietnamese", "korean", "arabic"].map(
  (s) => `src/design/fonts/${s}-fonts.tsx`,
);

void describe("patient page weight", () => {
  void it("splits each script's font CSS from the shared stylesheet", () => {
    // One static import anywhere is enough for the bundler to merge them back.
    for (const layout of ["src/app/[locale]/layout.tsx", "src/app/review/layout.tsx"]) {
      const bundled = bundledWith(layout);
      assert.ok(bundled.has("src/site/localization/locale-fonts.tsx"), layout);
      assert.deepEqual(
        scriptFonts.filter((file) => bundled.has(file)),
        [],
        layout,
      );
    }
  });

  void it("names a system font wherever a script's webfont may be absent", () => {
    const css = source("src/app/globals.css");
    for (const file of scriptFonts) {
      const variables = [...source(file).matchAll(/(--font-[\w-]+):\$\{/g)].map(([, name]) => name);
      assert.equal(variables.length, 2, file);
      for (const name of variables) {
        assert.ok(css.includes(`var(${name}, `), `${name} is used with a fallback`);
        assert.ok(!css.includes(`var(${name})`), `${name} is never used without one`);
      }
    }
  });

  void it("keeps the dictionaries out of the browser", () => {
    const clients = globSync("src/**/*.{ts,tsx}", { cwd: root }).filter((file) =>
      isClient(source(file)),
    );
    assert.ok(clients.includes("src/app/[locale]/not-found.tsx"));
    const offenders = clients.filter((file) =>
      [...bundledWith(file)].some((path) => path.includes("/localization/dictionaries/")),
    );
    assert.deepEqual(offenders, []);
  });

  void it("has 404 copy in every language", () => {
    assert.deepEqual(Object.keys(notFoundCopy).toSorted(), [...locales].toSorted());
    for (const field of ["title", "body", "homeCta", "contactCta"] as const) {
      const texts = locales.map((locale) => notFoundCopy[locale][field]);
      assert.ok(texts.every((text) => text.trim() !== ""));
      assert.equal(new Set(texts).size, locales.length, `${field} is translated`);
    }
  });

  void it("does not prefetch the patient site from the staff portal", () => {
    const links = ["portal-frame.tsx", "navigation/account-menu.tsx"].flatMap(
      (file) => source(`src/portal/parts/shell/${file}`).match(/<Link href="\/"[^>]*>/g) ?? [],
    );
    assert.equal(links.length, 3);
    for (const link of links) assert.match(link, /prefetch=\{false\}/);
  });

  void it("keeps zod out of the patient-page telemetry beacon and aligns manifest slugs", () => {
    const telemetry = [...bundledWith("src/site/telemetry/telemetry-client.ts")];
    for (const file of telemetry) {
      assert.doesNotMatch(source(file), /from\s+["']zod["']/u, `${file} must not import zod`);
    }
    assert.deepEqual(blogPosts.map((p) => p.slug).toSorted(), [...BLOG_SLUGS].toSorted());
    assert.deepEqual(
      educationTopics.map((t) => t.slug).toSorted(),
      [...EDUCATION_SLUGS].toSorted(),
    );
    assert.deepEqual(prepDocs.map((d) => d.slug).toSorted(), [...PREP_SLUGS].toSorted());
  });
});
