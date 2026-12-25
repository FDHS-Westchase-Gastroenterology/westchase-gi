import Link from "next/link";

import { Plus } from "@/design/icons";
import type { SchedulingSettings } from "@/domains/scheduling/contract/settings-contracts";
import { PortalPageHeader } from "@/portal/parts/shell/portal-page-header";

import { TypesView } from "./types-view";

import "@/portal/screens/settings/settings.css";

/* Settings › Appointment types (issue #352, Figma St3): what staff book,
   in the order they choose from, each type's length, the time it holds
   before and after, its icon and the providers who see it. Staff read it;
   admins change it, each change applied as it is made. */
export function AppointmentTypesScreen({
  settings,
  editing,
}: Readonly<{
  settings: SchedulingSettings;
  /** The type being edited, "new" while one is added, or null. */
  editing: string | null;
}>) {
  return (
    <>
      <PortalPageHeader
        title="Appointment types"
        actions={
          settings.canEdit ? (
            <Link href="?add=1" scroll={false} className="wgi-settings-command">
              <Plus aria-hidden="true" className="size-4" />
              Add type
            </Link>
          ) : null
        }
      />
      <TypesView settings={settings} editing={editing} />
    </>
  );
}
