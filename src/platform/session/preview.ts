import "server-only";

import { cookies } from "next/headers";

import { requiredSetting } from "@/platform/medplum/settings";
import { isVercelPreview } from "@/platform/preview/environment";
import { open, seal } from "@/platform/store/sealed";

import { SESSION_COOKIE, sessionCookie } from "./cookies";
import type { PortalSession } from "./sessions";

/* Each serverless instance has a separate memory store. Only the preview build can open this
   cookie. It holds a timestamp, never credentials, tokens or a caller-selected role. */
const OWNER = "fictional-preview-admin";
const LIFETIME = 12 * 60 * 60;

export async function signInToPreview(username: string, password: string): Promise<boolean> {
  if (!isVercelPreview() || username !== "admin" || password !== "123") return false;
  const jar = await cookies();
  jar.set(SESSION_COOKIE, seal(String(Date.now()), OWNER), sessionCookie(LIFETIME));
  return true;
}

export function readPreviewSession(handle: string, now: number): PortalSession | null {
  if (!isVercelPreview()) return null;
  const openedAt = Number(open(handle, OWNER));
  if (!openedAt || openedAt > now || now - openedAt >= LIFETIME * 1000) return null;
  return {
    memberId: requiredSetting("PREVIEW_MEMBER_ID"),
    accessToken: "portal-administrator",
    openedAt,
  };
}
