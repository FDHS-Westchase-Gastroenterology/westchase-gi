import { redirect } from "next/navigation";

import { isVercelPreview } from "@/platform/preview/environment";
import { getSessionUser } from "@/platform/session/auth";
import { AuthAlert, AuthCard } from "@/portal/screens/sign-in/auth-card";
import { LoginForm } from "@/portal/screens/sign-in/login-form";

const NOTICES = {
  invalid:
    "That setup or reset link is no longer valid. Request another reset or ask your portal administrator for a new invitation.",
  ended: "Your sign-in has ended. Sign in again to go on.",
} as const;

export default async function AdminLoginPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ auth?: string }> }>) {
  const [query, session] = await Promise.all([searchParams, getSessionUser()]);
  if (session) redirect("/admin");
  const notice = query.auth === "invalid" || query.auth === "ended" ? NOTICES[query.auth] : null;

  const preview = isVercelPreview();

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
          ? "Demo changes persist across requests for this preview deployment."
          : "Trouble signing in? Ask your portal administrator."
      }
    >
      {notice === null ? null : <AuthAlert className="mt-5">{notice}</AuthAlert>}
      <LoginForm preview={preview} />
    </AuthCard>
  );
}
