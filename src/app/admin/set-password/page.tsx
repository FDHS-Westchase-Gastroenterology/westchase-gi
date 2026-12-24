import { redirect } from "next/navigation";

import { AuthCard } from "@/app/admin/_auth/auth-card";
import { getVerifiedStaffAuthState, readPasswordAuthFlow } from "@/lib/portal/auth/auth";

import { PasswordForm } from "./password-form";

export default async function SetPasswordPage() {
  const staff = await getVerifiedStaffAuthState();
  if (staff === null || !staff.active) redirect("/admin/login?auth=invalid");

  const flow = await readPasswordAuthFlow(staff.id);
  const expectedFlow =
    staff.onboardedAt !== null && staff.onboardedAt !== "" ? "recovery" : "invite";
  if (flow === null || flow !== expectedFlow) {
    redirect("/admin/login?auth=invalid");
  }

  return (
    <AuthCard
      title={flow === "invite" ? "Create your password" : "Choose a new password"}
      description="Use at least 12 characters. This one-time setup expires shortly."
    >
      <PasswordForm mode={flow} />
    </AuthCard>
  );
}
