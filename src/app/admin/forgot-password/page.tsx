import { redirect } from "next/navigation";

import { getSessionUser } from "@/platform/session/auth";
import { AuthCard } from "@/portal/screens/sign-in/auth-card";
import { ResetRequestForm } from "@/portal/screens/sign-in/reset-request-form";

export default async function ForgotPasswordPage() {
  if (await getSessionUser()) redirect("/admin");
  return (
    <AuthCard
      title="Reset your password"
      description="Enter your staff email. If the account is eligible, we’ll send a secure reset link."
    >
      <ResetRequestForm />
    </AuthCard>
  );
}
