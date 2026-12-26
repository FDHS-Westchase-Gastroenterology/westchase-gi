import { redirect } from "next/navigation";

import { getSessionUser } from "@/platform/session/auth";
import { devSignInEnabled } from "@/platform/session/dev-sign-in";
import { LoginScreen } from "@/portal/screens/sign-in/auth-screens";

export default async function AdminLoginPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ password?: string; auth?: string }>;
}>) {
  const [query, session] = await Promise.all([searchParams, getSessionUser()]);
  // Signed-in staff skip straight to the portal home.
  if (session) redirect("/admin");

  return (
    <LoginScreen
      passwordUpdated={query.password === "updated"}
      linkInvalid={query.auth === "invalid"}
      allowPreviewAlias={devSignInEnabled()}
    />
  );
}
