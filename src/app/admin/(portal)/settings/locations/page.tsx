import { PortalPageHeader } from "@/app/admin/(portal)/_shell/portal-page-header";
import { readSchedulingSettings } from "@/domains/scheduling/server/service";
import { serviceClient } from "@/platform/database/service-client";
import { requireRole } from "@/platform/session/auth";

import { LocationsView } from "./locations-view";

import "@/app/admin/(portal)/settings/settings.css";

/* Settings › Locations (issue #352, Figma St5): the practice's offices,
   their addresses, office hours, who works at each and the days each is
   closed. Staff read it; admins change it, each change applied as it is
   made. */
export default async function SettingsLocationsPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ edit?: string }>;
}>) {
  const session = await requireRole("staff");
  const [settings, params] = await Promise.all([
    readSchedulingSettings(serviceClient(), session.id),
    searchParams,
  ]);
  if (!settings.ok) throw new Error(`Settings read failed: ${settings.code}`);

  return (
    <>
      <PortalPageHeader title="Locations" />
      <LocationsView settings={settings} editingId={params.edit ?? null} />
    </>
  );
}
