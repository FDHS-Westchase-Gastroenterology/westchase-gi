import { PortalUnavailableError } from "@/platform/session/availability";

/* Where src/proxy.ts sends a request whose session it could not check. It reads nothing and
   throws PortalUnavailableError so ../error.tsx renders the same outage page as the portal's
   own check. */
export const dynamic = "force-dynamic";

export default function UnavailablePage(): never {
  throw new PortalUnavailableError();
}
