import Link from "next/link";

import type { PasswordAuthFlow } from "@/platform/session/password-flow";

import { AuthCard } from "./auth-card";
import { ConfirmAuthForm } from "./confirm-form";
import { LoginForm } from "./login-form";
import { PasswordForm } from "./password-form";
import { ResetRequestForm } from "./reset-request-form";

/* Credentialed staff-portal auth screens over the shared AuthCard frame:
   sign-in, password reset request, one-time password setup, and link confirmation. */

export function LoginScreen({
  passwordUpdated,
  linkInvalid,
  allowPreviewAlias,
}: Readonly<{
  /** The visitor just chose a new password. */
  passwordUpdated: boolean;
  /** The setup or reset link the visitor followed no longer works. */
  linkInvalid: boolean;
  allowPreviewAlias: boolean;
}>) {
  return (
    <AuthCard
      title="Staff sign in"
      description="For practice staff only. Patient tools are on the main site."
      footer="Trouble signing in? Ask your portal administrator."
    >
      {passwordUpdated ? (
        <p
          data-testid="password-updated"
          className="mt-5 rounded-[var(--radius)] bg-[var(--color-mint-2)] px-4 py-3 text-sm font-bold text-[var(--color-ink)]"
        >
          Your password was updated. Sign in with your new password.
        </p>
      ) : null}
      {linkInvalid ? (
        <p
          role="alert"
          className="mt-5 rounded-[var(--radius)] bg-[var(--color-amber-soft)] px-4 py-3 text-sm font-bold text-[var(--color-ink)]"
        >
          That setup or reset link is no longer valid. Request another reset or ask your portal
          administrator for a new invitation.
        </p>
      ) : null}
      <LoginForm allowPreviewAlias={allowPreviewAlias} />
    </AuthCard>
  );
}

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

export function ConfirmAuthScreen() {
  return (
    <AuthCard
      title="Secure password setup"
      description="Recovery links open the new-password form directly. Invitation links are verified before setup."
      footer={
        <p>
          Link expired or already used?{" "}
          <Link
            href="/admin/forgot-password"
            className="font-bold text-[var(--color-teal-ink)] underline underline-offset-2"
          >
            Request a new link
          </Link>{" "}
          or ask your portal administrator for a new invitation.
        </p>
      }
    >
      <ConfirmAuthForm />
    </AuthCard>
  );
}
