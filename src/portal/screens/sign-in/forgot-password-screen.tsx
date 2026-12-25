import { AuthCard } from "./auth-card";
import { ResetRequestForm } from "./reset-request-form";

export function ForgotPasswordScreen() {
  return (
    <AuthCard
      title="Reset your password"
      description="Enter your staff email. If the account is eligible, we’ll send a secure reset link."
    >
      <ResetRequestForm />
    </AuthCard>
  );
}
