import { isDevelopment } from "@/platform/medplum/settings";

/**
 * Whether this process keeps its application tables in its own memory and sends no email, as the
 * tests do. It takes an explicit setting, and staging and production refuse it whatever else their
 * environment sets. There is no other way to sign in than the account system's, here or anywhere.
 */
export const localFixturesEnabled = (): boolean =>
  isDevelopment() && process.env.WGI_LOCAL_FIXTURES === "enabled";
