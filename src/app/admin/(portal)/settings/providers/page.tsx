import { readSchedulingSettings } from "@/domains/scheduling/server/settings/settings-read";
import { requireRole } from "@/platform/session/auth";
import { ProvidersScreen } from "@/portal/screens/settings/providers/providers-screen";

export default async function SettingsProvidersPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ provider?: string; add?: string }>;
}>) {
  const session = await requireRole("staff");
  const [settings, params] = await Promise.all([readSchedulingSettings(session), searchParams]);
  if (!settings.ok) throw new Error(`Settings read failed: ${settings.code}`);

  return (
    <ProvidersScreen
      settings={settings}
      initialId={params.provider ?? null}
      adding={params.add === "1"}
    />
  );
}
