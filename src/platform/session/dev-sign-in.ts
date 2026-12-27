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
