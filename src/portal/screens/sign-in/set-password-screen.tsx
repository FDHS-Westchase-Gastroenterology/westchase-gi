import type { PasswordAuthFlow } from "@/platform/session/password-flow";

import { AuthCard } from "./auth-card";
import { PasswordForm } from "./password-form";

export function SetPasswordScreen({ flow }: Readonly<{ flow: PasswordAuthFlow }>) {
  return (
    <AuthCard
      title={flow === "invite" ? "Create your password" : "Choose a new password"}
      description="Use at least 12 characters. This one-time setup expires shortly."
    >
      <PasswordForm mode={flow} />
    </AuthCard>
  );
}
