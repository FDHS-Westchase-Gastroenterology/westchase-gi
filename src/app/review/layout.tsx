import type { Metadata, Viewport } from "next";

import { fontVariables } from "@/design/fonts/fonts";
import { locales, site } from "@/domains/practice/site";
import { LocaleFonts } from "@/site/localization/locale-fonts";

import "@/app/globals.css";

// The master-QR landing page is deliberately outside the [locale] tree:
// One stable URL for the printed QR, no site chrome, language switching
// Inline (patients scan it in the office, often on cellular).

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: `Leave us a review | ${site.name}`,
  description:
    "Scan-to-review hub for Westchase Gastroenterology: share your experience on Google or Facebook, or reach the office in one tap.",
  alternates: { canonical: "/review" },
  icons: { icon: "/images/brand/favicon-fdhs-32.png" },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#20374e",
  colorScheme: "light",
};

export default function ReviewLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={fontVariables}>
      <body>
        {/* This page switches between all five languages in place. */}
        {locales.map((locale) => (
          <LocaleFonts key={locale} locale={locale} />
        ))}
        {children}
      </body>
    </html>
  );
}
