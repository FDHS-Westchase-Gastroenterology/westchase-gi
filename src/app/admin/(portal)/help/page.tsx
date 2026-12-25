import { requireRole } from "@/platform/session/auth";
import { HelpScreen } from "@/portal/screens/help/help-screen";

export default async function AdminHelpPage() {
  const session = await requireRole("staff");
  return <HelpScreen role={session.role} />;
}
