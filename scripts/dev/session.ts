import {
  exchangeCode,
  newVerifier,
  proveFactor,
  startSignIn,
} from "@/platform/session/identity-provider";
import { openSession } from "@/platform/session/sessions";

import { joinPortal, SIGN_IN } from "./settings";

/**
 * Signs somebody at the fictional practice in to the portal that `npm run dev` started on a port,
 * and returns what its session cookie holds. It takes the steps of the sign-in screen, at an
 * account system that exists only on this computer.
 */
export async function openLocalSession(
  port: number,
  email: string = SIGN_IN.administrator,
): Promise<string> {
  joinPortal(port);
  const { verifier, challenge } = newVerifier();
  const { password, code } = SIGN_IN;
  const first = await startSignIn({ email, password }, challenge);
  if (first.kind !== "code") throw new Error(`The password led to ${first.kind}`);
  const proven = await proveFactor(first.login, code);
  if (proven.kind !== "granted") throw new Error(`The code led to ${proven.kind}`);
  const tokens = await exchangeCode(proven.code, verifier);
  if (tokens === null) throw new Error("The sign-in ended without tokens");
  return (await openSession(tokens)).handle;
}
