import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { LOCALE_COOKIE, localeSet, locales } from "./domains/practice/site";
import type { Locale } from "./domains/practice/site";
import { INTAKE_FIELDS } from "./domains/requests/contract/intake";
import { NONCE_HEADER, portalPolicy } from "./platform/http/portal-policy";
import { PortalUnavailableError } from "./platform/session/availability";
import { SESSION_COOKIE, sessionCookie } from "./platform/session/cookies";
import { readSession } from "./platform/session/sessions";

// Legacy URL hygiene (Next 16 proxy convention — middleware.ts is
// Deprecated): the old site's form fell back to GET on some paths, so
// Patient-bearing query strings still arrive from stale links, bookmarks,
// And crawler caches. Any such request is redirected to the clean path
// BEFORE the document — and therefore any third-party resource it
// References — can load with those values in the URL.

const LEGACY_FORM_PATH = new RegExp(`^/(?:${locales.join("|")})/(?:contact|appointment)/?$`);

/** A static page with no portal data (src/app/admin/unavailable/page.tsx). */
const UNAVAILABLE_PATH = "/admin/unavailable";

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

  const carriesPatientData = INTAKE_FIELDS.some((param) => nextUrl.searchParams.has(param));
  if (!carriesPatientData) return null;

  const clean = nextUrl.clone();
  for (const param of INTAKE_FIELDS) {
    clean.searchParams.delete(param);
  }
  return NextResponse.redirect(clean, 301);
}

/** Screens anyone can open: they are how a person gets a session. */
const PUBLIC_PATHS: ReadonlySet<string> = new Set([
  "/admin/login",
  "/admin/login/verify",
  "/admin/forgot-password",
  "/admin/auth/confirm",
  "/admin/set-password",
]);

/** What a page of the portal is rendered with, and the policy its answer then carries. */
interface Passage {
  readonly request: { readonly headers: Headers };
  readonly policy: string;
}

/** Next.js takes the nonce for its own scripts from the policy among the request's headers. */
function openPassage(request: NextRequest): Passage {
  const nonce = randomBytes(16).toString("base64");
  const policy = portalPolicy(nonce);
  const headers = new Headers(request.headers);
  headers.set(NONCE_HEADER, nonce);
  headers.set("Content-Security-Policy", policy);
  return { request: { headers }, policy };
}

/** No answer about the portal is kept by a browser or a proxy, or names a page it came from. */
function sealed(response: NextResponse, policy: string): NextResponse {
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate, max-age=0");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

/** The session could not be checked: refuse the request without claiming staff are signed out. */
function unavailableAdminResponse(request: NextRequest, passage: Passage): NextResponse {
  if (request.method === "GET" || request.method === "HEAD") {
    const { request: rendered } = passage;
    return NextResponse.rewrite(new URL(UNAVAILABLE_PATH, request.url), { request: rendered });
  }
  return NextResponse.json(
    { ok: false, error: "Unavailable" },
    { status: 503, headers: { "X-Content-Type-Options": "nosniff" } },
  );
}

type SessionState = "ended" | "live" | "none" | "unknown";

/** Whether the browser's session still runs. Asking also keeps it from running out, and replaces
 * tokens that are about to. What its owner may do is for each page and action to check. */
async function sessionState(request: NextRequest): Promise<SessionState> {
  const handle = request.cookies.get(SESSION_COOKIE)?.value;
  if (handle === undefined || handle === "") return "none";
  try {
    return (await readSession(handle)) === null ? "ended" : "live";
  } catch (error) {
    if (!(error instanceof PortalUnavailableError)) {
      console.error("[portal-auth] a session could not be read");
    }
    return "unknown";
  }
}

async function protectAdminRequest(request: NextRequest, passage: Passage): Promise<NextResponse> {
  const pass = () => NextResponse.next({ request: passage.request });
  const { pathname } = request.nextUrl;
  // The flyer files and their .zip answer for themselves (401, not a redirect).
  const answersItself = ["/admin/review-flyers/assets/", "/admin/review-flyers/zip/"].some(
    (prefix) => pathname.startsWith(prefix),
  );
  if (PUBLIC_PATHS.has(pathname) || answersItself) return pass();

  const state = await sessionState(request);
  if (state === "live") return pass();
  if (state === "unknown") {
    /* A Server Action expects an RSC payload, not JSON. It reaches its own requireRole check and
       its form keeps what was typed. */
    return request.headers.has("next-action") ? pass() : unavailableAdminResponse(request, passage);
  }
  const login = new URL("/admin/login", request.url);
  if (state === "ended") login.searchParams.set("auth", "ended");
  const response = NextResponse.redirect(login);
  if (state === "ended") response.cookies.set(SESSION_COOKIE, "", sessionCookie(0));
  return response;
}

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/") {
    return localeRootRedirect(request);
  }

  const scrubResponse = scrubLegacyPatientQuery(request);
  if (scrubResponse) return scrubResponse;

  if (request.nextUrl.pathname.startsWith("/admin")) {
    const passage = openPassage(request);
    /* The unavailable page is never checked: Next.js can fetch a rewrite's target through this
       proxy again, and checking the session there would answer with the same rewrite without end. */
    const response =
      request.nextUrl.pathname === UNAVAILABLE_PATH
        ? NextResponse.next({ request: passage.request })
        : await protectAdminRequest(request, passage);
    return sealed(response, passage.policy);
  }

  return NextResponse.next();
}

export const config = {
  // Keep legacy query scrubbing tight while adding only the portal subtree, whose sessions are
  // Kept alive and checked here first.
  matcher: [
    "/",
    "/:locale(en|es|vi|ko|ar)/contact",
    "/:locale(en|es|vi|ko|ar)/appointment",
    "/admin/:path*",
  ],
};
