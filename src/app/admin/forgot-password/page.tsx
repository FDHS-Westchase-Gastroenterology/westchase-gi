import { redirect } from "next/navigation";

import { getSessionUser } from "@/platform/session/auth";
import { ForgotPasswordScreen } from "@/portal/screens/sign-in/forgot-password-screen";

export default async function ForgotPasswordPage() {
  const session = await getSessionUser();
  if (session) redirect("/admin");
  return <ForgotPasswordScreen />;
}
