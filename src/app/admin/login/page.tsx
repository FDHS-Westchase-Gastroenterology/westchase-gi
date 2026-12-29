import { redirect } from "next/navigation";

import { isVercelPreview } from "@/platform/preview/environment";
import { getSessionUser } from "@/platform/session/auth";
import { LoginScreen } from "@/portal/screens/sign-in/auth-screens";

export default async function AdminLoginPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ auth?: string }>;
}>) {
  const [query, session] = await Promise.all([searchParams, getSessionUser()]);
  // Signed-in staff skip straight to the portal home.
  if (session) redirect("/admin");

  return (
    <LoginScreen
      preview={isVercelPreview()}
      notice={query.auth === "invalid" || query.auth === "ended" ? query.auth : null}
    />
  );
}
