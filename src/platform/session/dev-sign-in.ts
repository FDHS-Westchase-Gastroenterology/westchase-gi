/** Production has no fixtures and no shared sign-in, whatever else its environment sets. */
const inProduction = () => process.env.APP_ENV === "production";

/**
 * Whether this process runs on local fixtures: application tables in memory, and the fictional
 * Medplum that `npm run dev` starts on this machine. It takes an explicit setting, so an
 * environment that sets nothing talks to real services or to nothing.
 */
export function localFixturesEnabled(): boolean {
  return !inProduction() && process.env.WGI_LOCAL_FIXTURES === "enabled";
}

/**
 * Whether the staff sign-in accepts the shared preview username and password
 * (PORTAL_PREVIEW_USERNAME / PORTAL_PREVIEW_PASSWORD) as the fictional admin. Only on local
 * fixtures: a deployed environment, staging included, signs staff in through Medplum with a
 * second factor and has no way around it.
 */
export function devSignInEnabled(): boolean {
  return localFixturesEnabled() && process.env.PORTAL_DEV_SIGN_IN === "enabled";
}
