import { getMaintainerAccessModel } from "@/domains/website/server/maintainers";
import { requireRole } from "@/platform/session/auth";
import { SoftwareScreen } from "@/portal/screens/settings/software/software-screen";

export default async function AdminSettingsSoftwarePage() {
  const session = await requireRole("staff");
  const model = await getMaintainerAccessModel(session);
  return <SoftwareScreen model={model} isAdmin={session.role === "admin"} />;
}
