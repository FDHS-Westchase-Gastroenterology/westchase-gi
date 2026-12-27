import reviewTargets from "./review-targets.json";

// Central site configuration for FDHS Westchase Gastroenterology.
// Facts carry dated provenance comments where useful; unresolved practice
// Confirmations are listed in README so a present value is never mistaken
// For confirmed merely because it is centralized here.

export const locales = ["en", "es", "vi", "ko", "ar"] as const;
export type Locale = (typeof locales)[number];
export const localeSet: ReadonlySet<string> = new Set(locales);
interface OfficeHours {
  opens: string;
  closes: string;
}

/** A wall-clock time in each locale's own twelve-hour form. */
const officeTimeFields = {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "UTC",
} as const;
const officeTimeFormatters = {
  en: new Intl.DateTimeFormat("en", officeTimeFields),
  es: new Intl.DateTimeFormat("es", officeTimeFields),
  vi: new Intl.DateTimeFormat("vi", officeTimeFields),
  ko: new Intl.DateTimeFormat("ko", officeTimeFields),
  ar: new Intl.DateTimeFormat("ar", officeTimeFields),
} as const satisfies Record<Locale, Intl.DateTimeFormat>;

function officeTime(value: string, locale: Locale): string {
  const [hour, minute] = value.split(":").map(Number);
  return officeTimeFormatters[locale].format(new Date(Date.UTC(2026, 0, 1, hour, minute)));
}

export function formatOfficeHours(locale: Locale, hours: Readonly<OfficeHours>): string {
  return `${officeTime(hours.opens, locale)} – ${officeTime(hours.closes, locale)}`;
}

/** Native-language labels for the language menu. */
export const localeNames = {
  en: "English",
  es: "Español",
  vi: "Tiếng Việt",
  ko: "한국어",
  ar: "العربية",
} as const satisfies Record<Locale, string>;

export function localeDir(locale: Locale): "ltr" | "rtl" {
  return locale === "ar" ? "rtl" : "ltr";
}

/** LocalStorage key for the once-per-visitor notice banner (30-day stamp).
 * Shared by the layout's pre-paint script and the banner's dismiss button. */
export const BANNER_KEY = "wgi-banner-dismissed";

/** Cookie recording the visitor's explicitly chosen locale. Read by the
 * proxy to send future visits to `/` to the right language. */
export const LOCALE_COOKIE = "wgi-locale";

export type ExternalFormsMode = "preview-poc" | "live" | "disabled";

interface HushformsWorkflowUrls {
  readonly en: string | null;
  readonly es: string | null;
}

export interface ExternalFormsConfig {
  /**
   * - "preview-poc": links resolve to internal zero-network POC routes (/preview/forms/...)
   *   in local/Preview builds only; automatically fails closed to "disabled" when
   *   VERCEL_ENV === "production".
   * - "live": link-only to verified https://hushforms.com/... URLs below (each workflow
   *   and language independently enabled only when non-null and valid).
   * - "disabled": all online Hushforms links off across the site (Call/Text/Portal/front desk only).
   */
  readonly mode: ExternalFormsMode;
  readonly appointmentRequest: HushformsWorkflowUrls;
  readonly newPatientPacket: HushformsWorkflowUrls;
  /** Optional clinic-provided eCW / healow Open Access public booking URL (zero API integration). */
  readonly healowOpenAccessUrl: string | null;
}

// The clinic's earlier Hushforms packets were gone when checked on 2026-12-27 (404, "No such
// Form"). docs/hushforms-blueprint.md lists what the clinic verifies before `live`.
const externalForms: ExternalFormsConfig = {
  mode: "preview-poc",
  appointmentRequest: { en: null, es: null },
  newPatientPacket: { en: null, es: null },
  healowOpenAccessUrl: null,
};

export const site = {
  name: "Westchase Gastroenterology",
  headerName: "FDHS Westchase Gastroenterology",
  network: "Florida Digestive Health Specialists",
  domain: "westchasegi.com",
  url: "https://westchasegi.com",
  phone: { display: "(813) 920-8882", href: "tel:+18139208882" },
  // Staffed by a human, answered within 24 hours; keep prominent (practice directive).
  textLine: { display: "(813) 564-0315", href: "sms:+18135640315" },
  // Confirmed by the practice 2026-07-08: 920-8883 is the correct fax (the old
  // Contact page's 920-5800 was wrong; office-gallery page had it right).
  fax: { display: "(813) 920-8883" },
  // 2026-07-10 debrief: use the contact-page address as the canonical public address.
  // Staff do not reliably monitor it, so appointment requests never go to this inbox:
  // Patients call, text, or use the clinic's own online form (externalForms below).
  email: "fdhswestchase@fdhs.com",
  // Confirmed by the practice 2026-07-05: these are the ONLY current procedure
  // Locations (the four facilities on the old site are outdated).
  affiliations: "AdventHealth Surgery Center Wellswood & AdventHealth Carrollwood",
  locations: [
    {
      id: "tampa",
      name: {
        en: "Tampa Office",
        es: "Oficina de Tampa",
        vi: "Văn phòng Tampa",
        ko: "탬파 진료소",
        ar: "مكتب تامبا",
      },
      street: "11912 Sheldon Road",
      city: "Tampa",
      region: "FL",
      postal: "33626",
      geo: { lat: 28.057047, lng: -82.584079 },
      mapsQuery: "Westchase Gastroenterology, 11912 Sheldon Road, Tampa, FL 33626",
      // Google Business Profile, marked practice-confirmed 2026-07-03, rechecked 2026-07-10.
      hours: { opens: "08:00", closes: "17:00" },
    },
    {
      id: "lutz",
      name: {
        en: "Lutz Office",
        es: "Oficina de Lutz",
        vi: "Văn phòng Lutz",
        ko: "루츠 진료소",
        ar: "مكتب لوتز",
      },
      street: "4695 Van Dyke Road",
      city: "Lutz",
      region: "FL",
      postal: "33558",
      geo: { lat: 28.145624, lng: -82.52381 },
      mapsQuery: "Westchase Gastroenterology, 4695 Van Dyke Road, Lutz, FL 33558",
      // Practice-confirmed 2026-07-10: 8:00–4:30. No separate Google profile surfaced.
      hours: { opens: "08:00", closes: "16:30" },
    },
  ],
  links: {
    // All external URLs verified live 2026-07-04 (recon link audit).
    portal: "https://mycw140.ecwcloud.com/portal19634/jsp/100mp/login_otp.jsp",
    googleReview: reviewTargets.practice.destination,
    googleMapsListing: "https://maps.app.goo.gl/a2TfakxY1pG2d6tm8",
    // The practice's live Facebook page (verified 2026-07-08: renders logged-out;
    // Page ID carries the old vanity slug's business_id — see REVIEW-LINKS.md).
    facebookPage: "https://www.facebook.com/profile.php?id=100064038010410",
    // Reviews tab verified publicly reachable logged-out 2026-07-08 (shows the
    // Existing recommendation; the "Do you recommend?" prompt appears on login).
    facebookReviews: "https://www.facebook.com/profile.php?id=100064038010410&sk=reviews",
    healthgradesTampa:
      "https://www.healthgrades.com/group-directory/fl-florida/tampa/westchase-gastroenterology-pa-oy57dpj",
    healthgradesLutz:
      "https://www.healthgrades.com/group-directory/fl-florida/lutz/westchase-gastroenterology-pa-oy57dnr",
    alphaOmega: "https://www.alphaomegawellnessfl.com",
  },
  externalForms,
} as const;

/** Keyless Google Maps iframe embed, localized. Verified live 2026-07-07:
 *  resolves 200 to /maps/embed for both office queries in en and es. */
export function mapEmbedUrl(query: string, locale: Locale): string {
  return `https://www.google.com/maps?q=${encodeURIComponent(query)}&z=15&output=embed&hl=${locale}`;
}

export function directionsUrl(query: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}`;
}

export function localePath(locale: Locale, path: string): string {
  const clean = path.startsWith("/") ? path : `/${path}`;
  return clean === "/" ? `/${locale}` : `/${locale}${clean}`;
}

/** Re-point a localized path at another locale without changing its page. */
export function pathInLocale(pathname: string, target: Locale): string {
  const rest = pathname.replace(new RegExp(`^/(${locales.join("|")})(?=/|$)`), "");
  return `/${target}${rest}`;
}
