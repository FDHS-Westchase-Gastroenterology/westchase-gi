import { readSchedulingSettings } from "@/domains/scheduling/server/settings/settings-read";
import { requireRole } from "@/platform/session/auth";
import { AppointmentTypesScreen } from "@/portal/screens/settings/appointment-types/appointment-types-screen";

export default async function SettingsAppointmentTypesPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ add?: string; type?: string }>;
}>) {
  const session = await requireRole("staff");
  const [settings, params] = await Promise.all([readSchedulingSettings(session), searchParams]);
  if (!settings.ok) throw new Error(`Settings read failed: ${settings.code}`);

  return (
    <AppointmentTypesScreen
      settings={settings}
      editing={params.add === "1" ? "new" : (params.type ?? null)}
    />
  );
}
