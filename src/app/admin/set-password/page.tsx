import { redirect } from "next/navigation";

import { readProgress } from "@/platform/session/progress";
import { SetPasswordScreen } from "@/portal/screens/sign-in/auth-screens";

export default async function SetPasswordPage() {
  const progress = await readProgress();
  if (progress?.kind !== "password") redirect("/admin/login?auth=invalid");

  return <SetPasswordScreen flow={progress.flow} />;
}
