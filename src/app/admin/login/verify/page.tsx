import { redirect } from "next/navigation";

import { readProgress } from "@/platform/session/progress";
import { FactorScreen } from "@/portal/screens/sign-in/auth-screens";

export default async function VerifyFactorPage() {
  const progress = await readProgress();
  if (progress?.kind !== "factor") redirect("/admin/login");
  const { setup } = progress;
  const key = setup === null ? null : new URL(setup.uri).searchParams.get("secret");

  return (
    <FactorScreen setup={setup === null || key === null ? null : { image: setup.image, key }} />
  );
}
