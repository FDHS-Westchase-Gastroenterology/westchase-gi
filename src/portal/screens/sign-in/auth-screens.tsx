import Link from "next/link";

import type { PasswordAuthFlow } from "@/platform/session/password-flow";

import { AuthCard } from "./auth-card";
import { ConfirmAuthForm } from "./confirm-form";
import { FactorForm } from "./factor-form";
import type { AuthenticatorSetup } from "./factor-form";
import { LoginForm } from "./login-form";
import { PasswordForm } from "./password-form";
import { ResetRequestForm } from "./reset-request-form";

/* Credentialed staff-portal auth screens over the shared AuthCard frame:
   sign-in, its authenticator step, password reset request, one-time password setup, and link
   confirmation. */

const NOTICES = {
  invalid:
    "That setup or reset link is no longer valid. Request another reset or ask your portal administrator for a new invitation.",
  ended: "Your sign-in has ended. Sign in again to go on.",
} as const;

export function LoginScreen({
  notice,
  preview = false,
}: Readonly<{
  preview?: boolean;
  /** Why the visitor landed here, when they did not come to sign in. */
  notice: keyof typeof NOTICES | null;
}>) {
  return (
    <AuthCard
      title="Staff sign in"
      description={
        preview
          ? "Preview with fictional data. Do not enter real patient information."
          : "For practice staff only. Patient tools are on the main site."
      }
      footer={
        preview
          ? "Changes are temporary and can reset between requests."
          : "Trouble signing in? Ask your portal administrator."
      }
    >
      {notice === null ? null : (
        <p
          role="alert"
          className="mt-5 rounded-[var(--radius)] bg-[var(--color-amber-soft)] px-4 py-3 text-sm font-bold text-[var(--color-ink)]"
        >
          {NOTICES[notice]}
        </p>
      )}
      <LoginForm preview={preview} />
    </AuthCard>
  );
}

/** The second step of every sign-in, and the first use of a new authenticator. */
export function FactorScreen({ setup }: Readonly<{ setup: AuthenticatorSetup | null }>) {
  return (
    <AuthCard
      title={setup === null ? "Enter your code" : "Set up your authenticator"}
      description={
        setup === null
          ? "Open your authenticator app and enter the code for Westchase GI."
          : "The portal asks for a code from your phone every time you sign in, so a password alone never opens it."
      }
      footer="Lost your phone, or a new one? Ask your portal administrator to reset your sign-in."
    >
      <FactorForm setup={setup} />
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
      description="Use at least 12 characters. This one-time setup expires in ten minutes."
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
