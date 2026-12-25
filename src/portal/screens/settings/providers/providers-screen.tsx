import Link from "next/link";

import { Plus } from "@/design/icons";
import type { SchedulingSettings } from "@/domains/scheduling/contract/settings-contracts";
import { PortalPageHeader } from "@/portal/parts/shell/portal-page-header";

import { ProvidersView } from "./providers-view";

import "@/portal/screens/settings/settings.css";

/* Settings › Providers (issue #352, Figma St1 and St2): who takes
   appointments, their weekly hours, time off and the types they see. Staff
   read it; admins change it, each change applied as it is made. */
export function ProvidersScreen({
  settings,
  initialId,
  adding,
}: Readonly<{
  settings: SchedulingSettings;
  initialId: string | null;
  adding: boolean;
}>) {
  return (
    <>
      <PortalPageHeader
        title="Providers"
        actions={
          settings.canEdit ? (
            <Link href="?add=1" scroll={false} className="wgi-settings-command">
              <Plus aria-hidden="true" className="size-4" />
              Add provider
            </Link>
          ) : null
        }
      />
      <ProvidersView
        settings={settings}
        initialId={initialId}
        adding={adding && settings.canEdit}
      />
    </>
  );
}
