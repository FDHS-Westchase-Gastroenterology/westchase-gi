/* Server-validated patient-site telemetry contract. Client callers import
   zero-zod allowlists from `./events` so `zod` never ships to patient pages. */

import { z } from "zod";

import { locales } from "@/domains/practice/site";

import {
  ANALYTICS_EVENTS,
  DEVICE_CLASSES,
  isAllowedRouteTemplate,
  TELEMETRY_ROUTE_TEMPLATES,
} from "./events";

export { ANALYTICS_EVENTS, TELEMETRY_ROUTE_TEMPLATES };
export type { AnalyticsEvent, DeviceClass } from "./events";

/**
 * The telemetry throttle, shared by every server. Distinct HMAC domain from intake
 * so buckets never mix. Counts are directional, not forensic.
 */
export const TELEMETRY_RATE_LIMIT = {
  domain: "wgi:telemetry-rate-limit:client:v1\0",
  limit: 300,
  windowSeconds: 600,
} as const;

export const telemetryEventSchema = z.object({
  event: z.enum(ANALYTICS_EVENTS),
  routeTemplate: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .refine(isAllowedRouteTemplate, "route_template_not_allowed"),
  locale: z.enum(locales),
  deviceClass: z.enum(DEVICE_CLASSES),
});
