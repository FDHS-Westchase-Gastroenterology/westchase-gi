/**
 * Preloaded into a scripts/verify-schema.mjs process (`node --import`) to stand in for everything
 * it can reach. `fetch` and the Supabase CLI answer like a healthy project whichever target asks,
 * so a probe that starts running against Production is recorded and fails the test; every other way
 * out of the process throws. Each attempt is one JSON line on file descriptor 3.
 *
 * It imports Node builtins only: loading the verifier from here would start it before the stand-ins
 * are in place. `VERIFY_SCHEMA_TEST_ANSWERS` is the path of the catalog answers as JSON, and
 * `VERIFY_SCHEMA_TEST_FAULT` names one answer to break.
 */
import childProcess from "node:child_process";
import { readFileSync, writeSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { Socket } from "node:net";

const answers = JSON.parse(readFileSync(process.env.VERIFY_SCHEMA_TEST_ANSWERS, "utf8"));
const fault = process.env.VERIFY_SCHEMA_TEST_FAULT;
const USER = { id: "00000000-0000-4000-8000-000000000001", email: "front.desk@example.test" };
const REQUEST_ID = "00000000-0000-4000-8000-000000000002";

const record = (attempt) => writeSync(3, `${JSON.stringify(attempt)}\n`);
const reply = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

function catalogRows(query) {
  const text = query.replaceAll(/\s+/g, " ");
  const answer = answers.find(([needle]) => text.includes(needle));
  if (!answer) throw new Error(`No fixture answers this verifier query: ${text}`);
  return answer[1];
}

function answerQuery(query) {
  if (fault === "writable-session" && query.includes("transaction_read_only")) {
    return [{ role_name: "postgres", read_only: "off" }];
  }
  const rows = catalogRows(query);
  return fault === "public-column-grant" && query.includes("as service_truncate")
    ? rows.map((row) => ({ ...row, authenticated_column_select: true }))
    : rows;
}

let staffRequest = null;
function createStaffRequest(body) {
  staffRequest ??= { body, actor: JSON.parse(body).p_actor_email };
  return staffRequest.body === body ? reply(200, REQUEST_ID) : reply(409, { code: "23505" });
}

function readRows(table, search) {
  if (table === "staff_profiles") {
    return [
      {
        user_id: USER.id,
        role: "admin",
        active: true,
        onboarded_at: "2026-01-01T00:00:00Z",
        staff_tours: [{ tour: "admin", status: "finished" }],
      },
    ];
  }
  if (table === "notification_recipients") return [{ active: true }];
  if (search.includes("closure_disposition")) {
    const status = fault === "rollback-survives" ? "contacted" : "new";
    return [{ status, follow_up_at: null, closure_disposition: null }];
  }
  if (!staffRequest || table === "notification_outbox") return [];
  return {
    requests: [{ status: "new", locale: "en", source_path: "/admin/requests/new" }],
    request_events: [{ type: "created", status: "recorded", meta: { origin: "staff" } }],
    audit_log: [
      {
        actor_email: staffRequest.actor,
        action: "request.create",
        entity: "requests",
        source: "staff",
        detail: { origin: "staff" },
      },
    ],
  }[table];
}

globalThis.fetch = async (input, init = {}) => {
  const { hostname, pathname, search } = new URL(input);
  const method = init.method ?? "GET";
  const authorization = new Headers(init.headers).get("authorization");
  record({ channel: "fetch", method, url: String(input), authorization, body: init.body });

  if (hostname === "api.supabase.com") {
    return fault === "query-refused"
      ? reply(403, { message: "Forbidden action" })
      : reply(201, answerQuery(JSON.parse(init.body).query));
  }
  if (pathname === "/auth/v1/token") {
    return reply(200, { access_token: "fictional-user-token", user: USER });
  }
  if (pathname === "/rest/v1/rpc/portal_create_staff_request") return createStaffRequest(init.body);
  if (pathname.startsWith("/rest/v1/rpc/")) return reply(400, { code: "23514" });
  if (method === "DELETE") return reply(204);
  if (method === "POST") return reply(201, [{ id: REQUEST_ID }]);
  if (authorization === "Bearer fictional-user-token") return reply(403, { code: "42501" });
  return reply(200, readRows(pathname.split("/").at(-1), search));
};

childProcess.execFileSync = (command, args) => {
  const query = args.at(-1);
  record({ channel: "cli", command, query });
  return JSON.stringify(answerQuery(query));
};
for (const name of ["exec", "execFile", "execSync", "fork", "spawn", "spawnSync"]) {
  childProcess[name] = () => {
    record({ channel: name });
    throw new Error(`Unexpected child process: ${name}`);
  };
}
syncBuiltinESMExports();
Socket.prototype.connect = () => {
  record({ channel: "socket" });
  throw new Error("Unexpected network connection");
};
