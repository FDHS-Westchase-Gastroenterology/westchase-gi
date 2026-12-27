import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";

import { fontVariables } from "@/design/fonts/fonts";
import { effectiveExternalFormsMode } from "@/domains/practice/external-forms";
import { site } from "@/domains/practice/site";

import "@/app/globals.css";

// The simulated Hushforms pages shown to the clinic on local and Preview
// Builds. They stand outside the [locale] tree with no site chrome and no
// Analytics. src/proxy.ts already refuses them on Production; this layout
// Refuses them again, at request time, so no build holds their HTML.

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Simulated form", template: `%s | ${site.name} (preview demo)` },
  robots: { index: false, follow: false },
  icons: { icon: "/images/brand/favicon-fdhs-32.png" },
};

export const viewport: Viewport = { colorScheme: "light" };

export default function PreviewFormsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  if (effectiveExternalFormsMode(site.externalForms, process.env.VERCEL_ENV) !== "preview-poc") {
    notFound();
  }
  return (
    <html lang="en" className={fontVariables}>
      <body>{children}</body>
    </html>
  );
}
