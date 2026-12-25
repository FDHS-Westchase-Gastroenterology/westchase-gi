import { PortalUnavailableError } from "@/platform/session/availability";

/* Where src/proxy.ts sends a request whose session it could not check. It throws, so that
   ../error.tsx answers with the same page, and the same error status, as the portal's own check.
   A page that returned normally would answer 200: Next.js drops the status of a proxy rewrite. */
export const dynamic = "force-dynamic";

export default function UnavailablePage(): never {
  throw new PortalUnavailableError();
}
