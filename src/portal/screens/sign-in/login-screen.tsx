import { AuthCard } from "./auth-card";
import { LoginForm } from "./login-form";

// Credentialed, quiet, unmistakably the practice: a single navy-anchored
// Card on the mint canvas. No patient chrome, no marketing.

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
