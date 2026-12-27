import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { effectiveExternalFormsMode } from "./domains/practice/external-forms";
import { LOCALE_COOKIE, localeSet, locales, site } from "./domains/practice/site";
import type { Locale } from "./domains/practice/site";

// Legacy URL hygiene (Next 16 proxy convention — middleware.ts is
// Deprecated): the old site's form fell back to GET on some paths, so
// Patient-bearing query strings still arrive from stale links, bookmarks,
// And crawler caches. Any such request is redirected to the clean path
// BEFORE the document — and therefore any third-party resource it
// References — can load with those values in the URL.

const LEGACY_FORM_PATH = new RegExp(`^/(?:${locales.join("|")})/(?:contact|appointment)/?$`);

/** The old site's form fields. */
export const LEGACY_PATIENT_QUERY_PARAMS = [
  "name",
  "phone",
  "email",
  "location",
  "time",
  "message",
] as const;

function isLocaleValue(value: string | undefined): value is Locale {
  return value !== undefined && localeSet.has(value);
}

/** First supported language in the Accept-Language list, by q-value. */
function negotiateLocale(header: string | null): Locale {
  if (header === null || header === "") return "en";

  const candidates = header
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.trim().split(";");
      const qParam = params.find((param) => param.trim().startsWith("q="));
      const q = qParam !== undefined && qParam !== "" ? Number.parseFloat(qParam.split("=")[1]) : 1;
      const primary = tag.trim().toLowerCase().split("-")[0];
      return { primary, q: Number.isNaN(q) ? 0 : q };
    })
    .filter((candidate) => candidate.q > 0)
    .sort((a, b) => b.q - a.q);

  for (const candidate of candidates) {
    if (isLocaleValue(candidate.primary)) return candidate.primary;
  }
  return "en";
}

/** `/` goes to the visitor's language: their last-used locale when the
 * cookie says so, otherwise the browser's Accept-Language, otherwise
 * English. Replaces the old unconditional `/` -> `/en` redirect that
 * landed every Spanish-dominant patient on the English site. */
function localeRootRedirect(request: NextRequest): NextResponse {
  const cookieLocale = request.cookies.get(LOCALE_COOKIE)?.value;
  const locale = isLocaleValue(cookieLocale)
    ? cookieLocale
    : negotiateLocale(request.headers.get("accept-language"));

  const destination = request.nextUrl.clone();
  destination.pathname = `/${locale}`;

  const response = NextResponse.redirect(destination, 307);
  // Language-dependent redirect: never let a shared cache pin one answer.
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Vary", "Accept-Language, Cookie");
  return response;
}

function scrubLegacyPatientQuery(request: NextRequest): NextResponse | null {
  const { nextUrl } = request;
  if (!LEGACY_FORM_PATH.test(nextUrl.pathname)) return null;

  const carriesPatientData = LEGACY_PATIENT_QUERY_PARAMS.some((param) =>
    nextUrl.searchParams.has(param),
  );
  if (!carriesPatientData) return null;

  const clean = nextUrl.clone();
  for (const param of LEGACY_PATIENT_QUERY_PARAMS) {
    clean.searchParams.delete(param);
  }
  return NextResponse.redirect(clean, 301);
}

/** For answers no cache may keep, no crawler may list and no next page may learn of. */
const PRIVATE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
} as const;

function plainAnswer(request: NextRequest, status: 404 | 410, text: string): NextResponse {
  return new NextResponse(request.method === "HEAD" ? null : text, {
    status,
    headers: {
      ...PRIVATE_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function isUnder(pathname: string, root: string): boolean {
  return pathname === root || pathname.startsWith(`${root}/`);
}

/** The simulated forms answer only where the site links to them, never on Production. */
function previewFormsResponse(request: NextRequest): NextResponse {
  if (effectiveExternalFormsMode(site.externalForms, process.env.VERCEL_ENV) !== "preview-poc") {
    return plainAnswer(request, 404, "Not found.");
  }
  return NextResponse.next({ headers: PRIVATE_HEADERS });
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  if (pathname === "/") return localeRootRedirect(request);
  if (isUnder(pathname, "/admin")) {
    return plainAnswer(request, 410, "This staff portal has been permanently retired.");
  }
  if (isUnder(pathname, "/preview/forms")) return previewFormsResponse(request);
  return scrubLegacyPatientQuery(request) ?? NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/:locale(en|es|vi|ko|ar)/contact",
    "/:locale(en|es|vi|ko|ar)/appointment",
    "/admin",
    "/admin/:path*",
    "/preview/forms",
    "/preview/forms/:path*",
  ],
};
