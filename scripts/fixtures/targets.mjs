/* Which database a fixture script may touch. Every script that writes fixtures reads its target
   through here, so one set of checks keeps Production out. Plain `node` runs this through
   scripts/seed-portal.mjs and scripts/verify-schema.mjs, so imports stay relative. No error
   repeats a URL or a credential. */

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export const SEED_TARGETS = ["local", "branch", "prod"];

/** The URL, accepted only as a bare HTTP origin. */
export function safeOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid target URL");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new Error("Target must be an HTTP origin without credentials, path, or query");
  return url;
}

export const isLoopback = (url) => LOOPBACK.has(url.hostname);

/** The Production project refs and URLs this environment names, under either spelling. */
export function productionExclusions(env) {
  return {
    refs: [env.SUPABASE_PROD_PROJECT_REF, env.SUPABASE_PROJECT_REF_PROD].filter(Boolean),
    urls: [env.SUPABASE_PROD_URL, env.SUPABASE_URL_PROD].filter(Boolean),
  };
}

/** Refuses `url`, or the project `ref` said to own it, when the environment names it Production. */
export function refuseProduction(url, ref, env) {
  const { refs, urls } = productionExclusions(env);
  if (
    refs.includes(ref) ||
    refs.some((item) => url.hostname === `${item}.supabase.co`) ||
    urls.some((item) => safeOrigin(item).hostname === url.hostname)
  )
    throw new Error("Refusing Production target");
}

function requireEnv(env, ...names) {
  for (const name of names) if (env[name]) return env[name];
  throw new Error(`Missing required environment variable: ${names.join(" or ")}`);
}

/**
 * The project and admin sign-in scripts/seed-portal.mjs writes. `local` takes a loopback URL only,
 * `branch` refuses a project the environment names as Production, and `prod` reads nothing but the
 * Production variables.
 */
export function seedPortalConfig(target, env) {
  if (!SEED_TARGETS.includes(target)) throw new Error("Unknown seed target");
  if (target === "prod") {
    return {
      url: safeOrigin(requireEnv(env, "SUPABASE_PROD_URL", "SUPABASE_URL_PROD")).origin,
      serviceKey: requireEnv(
        env,
        "SUPABASE_PROD_SERVICE_ROLE_KEY",
        "SUPABASE_SERVICE_ROLE_KEY_PROD",
      ),
      email: requireEnv(env, "PORTAL_PROD_ADMIN_EMAIL"),
      password: requireEnv(env, "PORTAL_PROD_ADMIN_PASSWORD"),
    };
  }

  const local = target === "local";
  const url = safeOrigin(
    local
      ? requireEnv(env, "NEXT_PUBLIC_SUPABASE_URL")
      : requireEnv(env, "SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"),
  );
  // Optional offline target; CI and PR verification use hosted branches.
  if (local && !isLoopback(url)) throw new Error("--target local requires a loopback Supabase URL");
  if (!local) refuseProduction(url, env.SUPABASE_BRANCH_PROJECT_REF, env);
  return {
    url: url.origin,
    serviceKey: local
      ? requireEnv(env, "SUPABASE_SERVICE_ROLE_KEY")
      : requireEnv(env, "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY"),
    email: requireEnv(env, "PORTAL_SEED_ADMIN_EMAIL"),
    password: requireEnv(env, "PORTAL_SEED_ADMIN_PASSWORD"),
  };
}

/** Reads the URL without letting Node's parse error, which keeps the password, escape. */
function parseDatabaseUrl(value) {
  try {
    const url = new URL(value);
    return {
      url,
      username: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.slice(1)) || "postgres",
    };
  } catch {
    throw new Error("The Preview Branch database URL is not a valid URL");
  }
}

/**
 * The database URL of the hosted Preview Branch `ref` and its decoded parts, from `POSTGRES_URL`
 * or `POSTGRES_URL_NON_POOLING`.
 *
 * Refuses anything but a branch-scoped connection for `ref`: the direct host
 * `db.<ref>.supabase.co`, or the shared pooler with the `postgres.<ref>` user. Also refuses
 * `sslmode=disable`. The pooler's transaction port (6543) is moved to session mode (5432): these
 * scripts need one database session to answer everything they send.
 */
export function previewDatabase(ref, env) {
  const { url, username, password, database } = parseDatabaseUrl(
    requireEnv(env, "POSTGRES_URL", "POSTGRES_URL_NON_POOLING"),
  );
  const direct = url.hostname === `db.${ref}.supabase.co`;
  const pooler = url.hostname.endsWith(".pooler.supabase.com") && username === `postgres.${ref}`;
  if (
    env.SUPABASE_PREVIEW_BRANCH !== "1" ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !(direct || pooler)
  ) {
    throw new Error("Database verification is Preview-Branch-only");
  }
  if (url.searchParams.getAll("sslmode").includes("disable")) {
    throw new Error("The Preview Branch database URL may not turn TLS off");
  }
  if (pooler && url.port === "6543") url.port = "5432";
  return { url, username, password, database, pooler };
}
