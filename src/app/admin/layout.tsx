import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";

import { portalFontVariables } from "@/design/fonts/portal-fonts";
import { NONCE_HEADER } from "@/platform/http/portal-policy";

import "@/app/globals.css";
import "@/portal/parts/shell/portal-workbench.css";

// The staff portal is a sibling segment to [locale] with its own root
// Layout: English-only, no patient Header/Footer/NoticeBanner, never
// Indexed. m2 packets build the real shell on top of this.

export const metadata: Metadata = {
  title: "Staff portal | Westchase Gastroenterology",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#2e4a61",
  colorScheme: "light",
};

export default async function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const nonce = (await headers()).get(NONCE_HEADER) ?? "";
  return (
    <html lang="en" className={portalFontVariables} data-scroll-behavior="smooth">
      <head>
        {/* Where the ui-sdk looks for the nonce of the style elements it adds. */}
        <meta property="csp-nonce" nonce={nonce} />
      </head>
      <body className="portal-scope min-h-dvh bg-[var(--color-paper)] text-[var(--color-body)]">
        {children}
      </body>
    </html>
  );
}
