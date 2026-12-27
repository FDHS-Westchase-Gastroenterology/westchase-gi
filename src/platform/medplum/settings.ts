import "server-only";

import { MedplumNotConfigured } from "./failure";

type Environment = Readonly<Partial<Record<string, string>>>;

export function setting(name: string, env: Environment = process.env): string | null {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? null : value;
}

export function requiredSetting(name: string, env: Environment = process.env): string {
  const value = setting(name, env);
  // The variable's name, never a value, so a deploy without one can be diagnosed.
  if (value === null) throw new MedplumNotConfigured(`${name} is not set`);
  return value;
}

export const isProduction = (env: Environment = process.env) =>
  setting("APP_ENV", env) === "production";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * The private Medplum server this app may talk to. It is reached over TLS; plain HTTP is accepted
 * only from this machine to itself, and never in production.
 */
export function medplumBaseUrl(env: Environment = process.env): string {
  const url = new URL(requiredSetting("MEDPLUM_BASE_URL", env));
  const local = url.protocol === "http:" && LOOPBACK.has(url.hostname) && !isProduction(env);
  if (url.protocol !== "https:" && !local) {
    throw new MedplumNotConfigured("MEDPLUM_BASE_URL must use https");
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw new MedplumNotConfigured("MEDPLUM_BASE_URL must be a plain base URL");
  }
  return url.href.endsWith("/") ? url.href : `${url.href}/`;
}
