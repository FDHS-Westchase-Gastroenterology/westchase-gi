import { redirect } from "next/navigation";

import { readProgress } from "@/platform/session/progress";
import { AuthCard } from "@/portal/screens/sign-in/auth-card";
import { FactorForm } from "@/portal/screens/sign-in/factor-form";

export default async function VerifyFactorPage() {
  const progress = await readProgress();
  if (progress?.kind !== "factor") redirect("/admin/login");
  const { setup } = progress;
  const key = setup === null ? null : new URL(setup.uri).searchParams.get("secret");
  const enrollment = setup === null || key === null ? null : { image: setup.image, key };

  return (
    <AuthCard
      title={enrollment === null ? "Enter your code" : "Set up your authenticator"}
      description={
        enrollment === null
          ? "Open your authenticator app and enter the code for Westchase GI."
          : "The portal asks for a code from your phone every time you sign in, so a password alone never opens it."
      }
      footer="Lost your phone, or a new one? Ask your portal administrator to reset your sign-in."
    >
      <FactorForm setup={enrollment} />
    </AuthCard>
  );
}
