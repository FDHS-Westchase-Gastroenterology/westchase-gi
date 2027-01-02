import "server-only";

import { isVercelPreview } from "@/platform/preview/environment";
import { previewSettings } from "@/platform/preview/runtime";

import { MedplumNotConfigured } from "./failure";

type Environment = Readonly<Partial<Record<string, string>>>;

export function setting(name: string, env: Environment = process.env): string | null {
  const source = env === process.env && isVercelPreview() ? previewSettings() : env;
  const value = source[name]?.trim();
  return value === undefined || value === "" ? null : value;
}

export function requiredSetting(name: string, env: Environment = process.env): string {
  const value = setting(name, env);
  // The variable's name, never a value, so a deploy without one can be diagnosed.
  if (value === null) throw new MedplumNotConfigured(`${name} is not set`);
  return value;
}

/** Whether this process runs on a developer's computer and not in an environment anybody else uses.
 * Staging and production name themselves, and any name but this one counts as one of those. */
export const isDevelopment = (env: Environment = process.env) =>
  (setting("APP_ENV", env) ?? "development") === "development";

/** Whether this process keeps its application tables in memory and sends no email, as tests do.
 * Vercel previews always use the fictional practice, never AWS. */
export const localFixturesEnabled = (): boolean =>
  isVercelPreview() || (isDevelopment() && process.env.WGI_LOCAL_FIXTURES === "enabled");

/** Where something on this computer stands in for an AWS service. A deployed environment has no
 * such place, whatever its settings say. */
export const standInFor = (name: string, env: Environment = process.env): string | null =>
  isDevelopment(env) ? setting(name, env) : null;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * The private Medplum server this app may talk to. It is reached over TLS; plain HTTP is accepted
 * only from this machine to itself, and never in a deployed environment.
 */
export function medplumBaseUrl(env: Environment = process.env): string {
  const url = new URL(requiredSetting("MEDPLUM_BASE_URL", env));
  const local = url.protocol === "http:" && LOOPBACK.has(url.hostname) && isDevelopment(env);
  if (url.protocol !== "https:" && !local) {
    throw new MedplumNotConfigured("MEDPLUM_BASE_URL must use https");
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw new MedplumNotConfigured("MEDPLUM_BASE_URL must be a plain base URL");
  }
  return url.href.endsWith("/") ? url.href : `${url.href}/`;
}
