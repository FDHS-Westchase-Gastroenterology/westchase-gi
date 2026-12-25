import { redirect } from "next/navigation";

import { getVerifiedStaffAuthState, readPasswordAuthFlow } from "@/platform/session/auth";
import { expectedPasswordFlow } from "@/platform/session/password-flow";
import { SetPasswordScreen } from "@/portal/screens/sign-in/set-password-screen";

export default async function SetPasswordPage() {
  const staff = await getVerifiedStaffAuthState();
  if (staff?.active !== true) redirect("/admin/login?auth=invalid");

  const flow = await readPasswordAuthFlow(staff.id);
  if (flow === null || flow !== expectedPasswordFlow(staff.onboardedAt)) {
    redirect("/admin/login?auth=invalid");
  }

  return <SetPasswordScreen flow={flow} />;
}
