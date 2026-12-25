import type { SchedulingSettings } from "@/domains/scheduling/contract/settings-contracts";
import { PortalPageHeader } from "@/portal/parts/shell/portal-page-header";

import { LocationsView } from "./locations-view";

import "@/portal/screens/settings/settings.css";

/* Settings › Locations (issue #352, Figma St5): the practice's offices,
   their addresses, office hours, who works at each and the days each is
   closed. Staff read it; admins change it, each change applied as it is
   made. */
export function LocationsScreen({
  settings,
  editingId,
}: Readonly<{
  settings: SchedulingSettings;
  editingId: string | null;
}>) {
  return (
    <>
      <PortalPageHeader title="Locations" />
      <LocationsView settings={settings} editingId={editingId} />
    </>
  );
}
