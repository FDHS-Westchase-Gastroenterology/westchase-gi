import { readSchedulingSettings } from "@/domains/scheduling/server/settings/settings-read";
import { requireRole } from "@/platform/session/auth";
import { LocationsScreen } from "@/portal/screens/settings/locations/locations-screen";

export default async function SettingsLocationsPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ edit?: string }>;
}>) {
  const session = await requireRole("staff");
  const [settings, params] = await Promise.all([readSchedulingSettings(session), searchParams]);
  if (!settings.ok) throw new Error(`Settings read failed: ${settings.code}`);

  return <LocationsScreen settings={settings} editingId={params.edit ?? null} />;
}
