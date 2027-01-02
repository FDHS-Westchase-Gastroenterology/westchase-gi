// Client-safe, zero-zod patient-site telemetry allowlists.

import {
  BLOG_SLUGS,
  DOCUMENT_IDS,
  EDUCATION_SLUGS,
  PREP_SLUGS,
  STATIC_ROUTE_TEMPLATES,
} from "@/domains/practice/manifest";

export const ANALYTICS_EVENTS = [
  "page_view",
  "form_view",
  "form_submit",
  "form_success",
  "form_failure",
  "form_unknown",
  "form_throttled",
  "cta_tap_call",
  "cta_tap_text",
  "cta_tap_patient_portal",
  "cta_tap_hushforms",
  "cta_tap_review",
  "chooser_shown",
  "chooser_accepted_hint",
  "chooser_switched",
  "chooser_kept_current",
  "chooser_dismissed",
  "banner_dismissed",
  "doc_download",
  "doc_request_by_text",
] as const;
export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[number];

export const DEVICE_CLASSES = ["mobile", "tablet", "desktop"] as const;
export type DeviceClass = (typeof DEVICE_CLASSES)[number];

export const TELEMETRY_ROUTE_TEMPLATES = [
  ...STATIC_ROUTE_TEMPLATES,
  ...PREP_SLUGS.map((slug) => `/procedure-prep/${slug}`),
  ...EDUCATION_SLUGS.map((slug) => `/patient-education/${slug}`),
  ...BLOG_SLUGS.map((slug) => `/blog/${slug}`),
  ...DOCUMENT_IDS.map((id) => `documents:${id}`),
] as const;

const eventSet = new Set<string>(ANALYTICS_EVENTS);
const routeTemplateSet = new Set<string>(TELEMETRY_ROUTE_TEMPLATES);

export const isAnalyticsEvent = (value: string | undefined): value is AnalyticsEvent =>
  value !== undefined && eventSet.has(value);

export const isAllowedRouteTemplate = (value: string): boolean => routeTemplateSet.has(value);
