// Patient-site fonts that every locale loads.
//
// EN/ES keep the practice's own pairing (Lato body / Trocchi display).
// The other locales pair on the same serif-display + sans-body axis with
// Families that actually cover their scripts (Trocchi/Lato have no
// Vietnamese, Hangul, or Arabic coverage):
//   Vi — vietnamese-fonts.tsx: Aleo (slab serif) + Be Vietnam Pro
//   Ko — korean-fonts.tsx: Noto Serif KR + Noto Sans KR
//   Ar — arabic-fonts.tsx: Noto Naskh Arabic + Noto Sans Arabic
// Their @font-face rules are render-blocking CSS (Korean alone is 248 faces),
// So a page loads only its own locale's file, through locale-fonts.tsx. Do
// Not import those files anywhere else: Next puts all CSS a Server Component
// Can reach on every page under it, even behind import(), and one static
// Import lets the bundler merge a script's faces into the shared stylesheet.
// The CSS side lives in globals.css: `:lang()` blocks remap --font-display /
// --font-body, so components never reference a family directly.

import { Lato, Trocchi } from "next/font/google";

const lato = Lato({
  variable: "--font-lato",
  subsets: ["latin"],
  weight: ["400", "700", "900"],
  display: "swap",
});

const trocchi = Trocchi({
  variable: "--font-trocchi",
  subsets: ["latin"],
  weight: "400",
  display: "swap",
});

/** The Latin font variables, applied on <html>. */
export const fontVariables = [lato.variable, trocchi.variable].join(" ");
