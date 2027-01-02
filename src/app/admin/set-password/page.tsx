import { redirect } from "next/navigation";

import { readProgress } from "@/platform/session/progress";
import { AuthCard } from "@/portal/screens/sign-in/auth-card";
import { PasswordForm } from "@/portal/screens/sign-in/password-form";

export default async function SetPasswordPage() {
  const progress = await readProgress();
  if (progress?.kind !== "password") redirect("/admin/login?auth=invalid");

  return (
    <AuthCard
      title={progress.flow === "invite" ? "Create your password" : "Choose a new password"}
      description="Use at least 12 characters. This one-time setup expires in ten minutes."
    >
      <PasswordForm mode={progress.flow} />
    </AuthCard>
  );
}
