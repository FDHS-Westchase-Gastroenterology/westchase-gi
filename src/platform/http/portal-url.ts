import "server-only";

/** Build an application-owned URL without accepting an absolute/open-redirect
 * target. HTTP remains valid for local Playwright; production supplies HTTPS. */
export function portalUrl(path: string): string | null {
  const base = process.env.PORTAL_BASE_URL?.trim();
  if (base === undefined || base === "" || !path.startsWith("/") || path.startsWith("//")) {
    return null;
  }

  try {
    const baseUrl = new URL(base);
    if (
      (baseUrl.protocol !== "http:" && baseUrl.protocol !== "https:") ||
      baseUrl.username ||
      baseUrl.password
    ) {
      return null;
    }

    const target = new URL(path, baseUrl);
    return target.origin === baseUrl.origin ? target.toString() : null;
  } catch {
    return null;
  }
}
