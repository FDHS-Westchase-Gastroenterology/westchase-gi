import Link from "next/link";

import { PortalPageHeader } from "@/app/admin/(portal)/_shell/portal-page-header";
import { Plus } from "@/design/icons";
import { readSchedulingSettings } from "@/domains/scheduling/server/service";
import { serviceClient } from "@/platform/database/service-client";
import { requireRole } from "@/platform/session/auth";

import { ProvidersView } from "./providers-view";

import "@/app/admin/(portal)/settings/settings.css";

/* Settings › Providers (issue #352, Figma St1 and St2): who takes
   appointments, their weekly hours, time off and the types they see. Staff
   read it; admins change it, each change applied as it is made. */
export default async function SettingsProvidersPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ provider?: string; add?: string }>;
}>) {
  const session = await requireRole("staff");
  const [settings, params] = await Promise.all([
    readSchedulingSettings(serviceClient(), session.id),
    searchParams,
  ]);
  if (!settings.ok) throw new Error(`Settings read failed: ${settings.code}`);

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
        initialId={params.provider ?? null}
        adding={params.add === "1" && settings.canEdit}
      />
    </>
  );
}
