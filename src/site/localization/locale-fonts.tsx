"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";

import type { Locale } from "@/domains/practice/site";

/** If a font file fails to load, the text stays in system fonts and the page keeps working. */
function SystemFonts() {
  return null;
}

// Only next/dynamic inside a Client Component gives each import its own
// Stylesheet. The server still writes it into <head>, before first paint.
const fontsByLocale = {
  en: null,
  es: null,
  vi: dynamic(async () =>
    import("@/design/fonts/vietnamese-fonts").then(
      (fonts) => fonts.VietnameseFonts,
      () => SystemFonts,
    ),
  ),
  ko: dynamic(async () =>
    import("@/design/fonts/korean-fonts").then(
      (fonts) => fonts.KoreanFonts,
      () => SystemFonts,
    ),
  ),
  ar: dynamic(async () =>
    import("@/design/fonts/arabic-fonts").then(
      (fonts) => fonts.ArabicFonts,
      () => SystemFonts,
    ),
  ),
} as const satisfies Record<Locale, ComponentType | null>;

/** Loads the fonts of the page's own script. EN and ES need none beyond fonts.ts. */
export function LocaleFonts({ locale }: Readonly<{ locale: Locale }>) {
  const Fonts = fontsByLocale[locale];
  // No Suspense boundary: React must wait for the fonts' CSS before it shows a
  // Page it renders in the browser (a 404, a switch of language), or text jumps.
  return Fonts === null ? null : <Fonts />;
}
