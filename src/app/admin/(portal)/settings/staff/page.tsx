import { readStaffList } from "@/domains/staff/server/staff-list";
import { requireRole } from "@/platform/session/auth";
import { StaffScreen } from "@/portal/screens/settings/staff/staff-screen";

export default async function SettingsStaffPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ invite?: string }>;
}>) {
  const session = await requireRole("staff");
  const [{ staff, signInReadFailed }, params] = await Promise.all([readStaffList(), searchParams]);
  /* Read once on the server, so "Today" and "Yesterday" match what the
     client hydrates with. */
  const now = new Date().toISOString();

  return (
    <StaffScreen
      staff={staff}
      canEdit={session.role === "admin"}
      selfUserId={session.id}
      signInReadFailed={signInReadFailed}
      now={now}
      inviting={params.invite === "1"}
    />
  );
}
