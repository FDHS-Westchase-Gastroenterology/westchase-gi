import type { ExternalFormsConfig, ExternalFormsMode, Locale } from "./site";

/**
 * Where the site's online-form links lead, decided in one place. Patient
 * information is only ever typed on the clinic's own HIPAA-covered Hushforms
 * page, so this module hands out links and nothing else. Pure functions: the
 * caller passes `VERCEL_ENV`, and only server code may read it.
 */

/** The two languages the clinic's forms come in. */
export type FormLocale = "en" | "es";

export function isFormLocale(value: string): value is FormLocale {
  return value === "en" || value === "es";
}

export type FormWorkflow = "appointment-request" | "new-patient";

export interface ResolvedFormLink {
  readonly href: string;
  readonly formLocale: FormLocale;
  /** The form is not in the visitor's language, which the page must say. */
  readonly isFallbackLanguage: boolean;
  /** Leads to the simulated form under /preview/forms, never a real one. */
  readonly isPreviewPoc: boolean;
  /** Leaves this site, so it renders as a plain anchor. */
  readonly isExternal: boolean;
}

export interface NewPatientPacketLinks {
  readonly en: ResolvedFormLink | null;
  readonly es: ResolvedFormLink | null;
  /** The one the header menu offers. */
  readonly preferredForNav: ResolvedFormLink | null;
}

/** The mode in force. The simulated forms never run on Production. */
export function effectiveExternalFormsMode(
  config: Readonly<ExternalFormsConfig>,
  vercelEnv: string | undefined,
): ExternalFormsMode {
  return config.mode === "preview-poc" && vercelEnv === "production" ? "disabled" : config.mode;
}

function httpsUrl(value: string | null): URL | null {
  const url = value === null ? null : URL.parse(value);
  return url?.protocol === "https:" ? url : null;
}

function hushformsUrl(value: string | null): string | null {
  const url = httpsUrl(value);
  if (url === null) return null;
  const isHushforms = url.hostname === "hushforms.com" || url.hostname.endsWith(".hushforms.com");
  return isHushforms ? url.href : null;
}

/** The form in one language, or null when that language has none to offer. */
function formLink(
  workflow: FormWorkflow,
  formLocale: FormLocale,
  locale: Locale,
  config: Readonly<ExternalFormsConfig>,
  vercelEnv: string | undefined,
): ResolvedFormLink | null {
  const mode = effectiveExternalFormsMode(config, vercelEnv);
  if (mode === "disabled") return null;

  const isFallbackLanguage = formLocale !== locale;
  if (mode === "preview-poc") {
    return {
      href: `/preview/forms/${workflow}/${formLocale}`,
      formLocale,
      isFallbackLanguage,
      isPreviewPoc: true,
      isExternal: false,
    };
  }

  const urls = workflow === "new-patient" ? config.newPatientPacket : config.appointmentRequest;
  const href = hushformsUrl(urls[formLocale]);
  return href === null
    ? null
    : { href, formLocale, isFallbackLanguage, isPreviewPoc: false, isExternal: true };
}

/** Spanish visitors get the Spanish form first and everyone else the English one. */
export function resolveAppointmentFormLink(
  locale: Locale,
  config: Readonly<ExternalFormsConfig>,
  vercelEnv: string | undefined,
): ResolvedFormLink | null {
  const en = formLink("appointment-request", "en", locale, config, vercelEnv);
  const es = formLink("appointment-request", "es", locale, config, vercelEnv);
  return locale === "es" ? (es ?? en) : (en ?? es);
}

export function resolveNewPatientPacketLinks(
  locale: Locale,
  config: Readonly<ExternalFormsConfig>,
  vercelEnv: string | undefined,
): NewPatientPacketLinks {
  const en = formLink("new-patient", "en", locale, config, vercelEnv);
  const es = formLink("new-patient", "es", locale, config, vercelEnv);
  return { en, es, preferredForNav: locale === "es" ? (es ?? en) : (en ?? es) };
}

/** The clinic's public healow booking page. It is separate from the Hushforms modes. */
export function resolveHealowBookingUrl(config: Readonly<ExternalFormsConfig>): string | null {
  return httpsUrl(config.healowOpenAccessUrl)?.href ?? null;
}
