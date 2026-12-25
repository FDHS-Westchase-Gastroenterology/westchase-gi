/** The two one-time-link flows that may set a password (spec: staff onboarding and recovery). */
export const PASSWORD_AUTH_FLOWS = ["invite", "recovery"] as const;
export type PasswordAuthFlow = (typeof PASSWORD_AUTH_FLOWS)[number];

export function parsePasswordAuthFlow(raw: string): PasswordAuthFlow | null {
  return PASSWORD_AUTH_FLOWS.find((flow) => flow === raw) ?? null;
}

export const RESET_REQUEST_MESSAGE =
  "If an active staff account exists for that email, you’ll receive a password reset link.";

// This mirrors the intended hosted Auth setting and the committed local
// Configuration. Development and Production are still verified separately.
export const PASSWORD_RESET_RESEND_COOLDOWN_SECONDS = 60;
