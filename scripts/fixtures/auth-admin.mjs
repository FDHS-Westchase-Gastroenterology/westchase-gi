/* The Supabase service API as the fixture scripts use it: the Auth admin users endpoint, and the
   headers and response handling its REST calls share. Plain `node` runs this through
   scripts/seed-portal.mjs, so imports stay relative. Errors carry the operation, the status and
   the provider's message, with every key, password and URL taken out. */
import { asJsonObject, asJsonString, jsonSchema } from "../../src/platform/json.ts";

/**
 * @typedef {{ id: string, email?: string, app_metadata?: Record<string, unknown> }} AuthUser
 * @typedef {(url: string, init: RequestInit) => Promise<Response>} Fetcher
 */

const PAGE_SIZE = 100;
const MAX_PAGES = 100;

export function serviceHeaders(serviceKey) {
  return {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };
}

function redact(text, secrets) {
  let safe = text;
  for (const secret of secrets) if (secret) safe = safe.replaceAll(secret, "<redacted>");
  return safe.replaceAll(/[a-z][a-z\d+.-]*:\/\/\S+/gi, "<url>");
}

export function providerMessage(payload) {
  const parsed = jsonSchema.safeParse(payload);
  const object = parsed.success ? asJsonObject(parsed.data) : null;
  if (!object) return null;
  return (
    asJsonString(object.message) ??
    asJsonString(object.msg) ??
    asJsonString(object.error_description) ??
    asJsonString(object.error)
  );
}

export function parseBody(text) {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

/**
 * Sends one request with the service key and returns the decoded body, or null for an empty one.
 * `secrets` names values besides the key that a provider message might repeat.
 *
 * @param {{ serviceKey: string, fetcher?: Fetcher }} access
 * @param {{ operation: string, url: string, method?: string, headers?: Record<string, string>,
 *   body?: unknown, secrets?: readonly (string | undefined)[] }} request
 */
export async function serviceRequest(
  { serviceKey, fetcher = fetch },
  { operation, url, method = "GET", headers = {}, body, secrets = [] },
) {
  const init = { method, headers: { ...serviceHeaders(serviceKey), ...headers } };
  if (body !== undefined) init.body = JSON.stringify(body);
  let response;
  let text;
  try {
    response = await fetcher(url, init);
    text = await response.text();
  } catch {
    // A fetch error can quote the URL it was given.
    throw new Error(`${operation} failed: no response`);
  }
  const payload = parseBody(text);
  if (!response.ok) {
    const message = providerMessage(payload);
    throw new Error(
      `${operation} failed (${response.status})${message ? `: ${redact(message, [serviceKey, ...secrets])}` : ""}`,
    );
  }
  return payload;
}

/**
 * The Auth admin users endpoint of one project. `url` is the project's origin.
 *
 * @param {Readonly<{ url: string, serviceKey: string }>} project
 * @param {Fetcher} fetcher
 */
export function createAuthAdmin({ url, serviceKey }, fetcher = fetch) {
  const users = `${url}/auth/v1/admin/users`;
  const send = (request) => serviceRequest({ serviceKey, fetcher }, request);

  /** @returns {Promise<AuthUser>} */
  async function save(request) {
    const payload = await send({ ...request, secrets: [request.body.password] });
    const user = payload?.user ?? payload;
    if (!user?.id || !user?.email) throw new Error(`${request.operation} did not return the user`);
    return user;
  }

  return {
    /** Every user. Follows `next_page` when the answer names one, else reads on past a full page.
     *  @returns {Promise<AuthUser[]>} */
    async list() {
      const all = [];
      let page = 1;
      for (let read = 0; read < MAX_PAGES; read += 1) {
        const payload = await send({
          operation: "List auth users",
          url: `${users}?page=${page}&per_page=${PAGE_SIZE}`,
        });
        const answer = asJsonObject(payload);
        const batch = answer?.users ?? [];
        if (answer === null || !Array.isArray(batch))
          throw new Error("List auth users did not return a user list");
        all.push(...batch);
        const more = "next_page" in answer ? answer.next_page : batch.length === PAGE_SIZE;
        if (!more || batch.length === 0) return all;
        page = "next_page" in answer ? Number(answer.next_page) : page + 1;
      }
      throw new Error("List auth users has too many pages; refusing a partial list");
    },
    create: (body, operation = "Create auth user") =>
      save({ operation, url: users, method: "POST", body }),
    update: (id, body, operation = "Update auth user") =>
      save({ operation, url: `${users}/${encodeURIComponent(id)}`, method: "PUT", body }),
    async remove(id) {
      await send({
        operation: "Remove auth user",
        url: `${users}/${encodeURIComponent(id)}`,
        method: "DELETE",
      });
    },
  };
}

/**
 * Creates the seed admin, or resets its password and role and keeps its other app metadata.
 *
 * @param {ReturnType<typeof createAuthAdmin>} auth
 * @param {Readonly<{ email: string, password: string }>} admin
 */
export async function ensureAdminUser(auth, { email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const users = await auth.list();
  const existing = users.find((user) => user.email?.trim().toLowerCase() === normalizedEmail);
  const body = {
    password,
    email_confirm: true,
    app_metadata: { ...existing?.app_metadata, role: "admin" },
  };
  return existing
    ? auth.update(existing.id, body, "Update seed admin")
    : auth.create({ ...body, email: normalizedEmail }, "Create seed admin");
}
