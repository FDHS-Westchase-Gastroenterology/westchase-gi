/**
 * Preloaded into a scripts/verify-schema.mjs process (`node --import`) to stand in for everything
 * it can reach. `fetch` and a Supabase database host answer like a healthy project whichever target
 * asks, so a probe that starts running against Production is recorded and fails the test; every
 * other way out of the process throws. Each attempt is one JSON line on file descriptor 3.
 *
 * The database is played at the socket: the real postgres.js client connects, asks for TLS and
 * speaks the wire protocol to `serveDatabase`, and no byte leaves the process.
 *
 * It imports Node builtins only: loading the verifier from here would start it before the stand-ins
 * are in place. `VERIFY_SCHEMA_TEST_ANSWERS` is the path of the catalog answers as JSON, and
 * `VERIFY_SCHEMA_TEST_FAULT` names one answer to break.
 */
import childProcess from "node:child_process";
import { readFileSync, writeSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { Socket } from "node:net";
import tls from "node:tls";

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

for (const name of ["exec", "execFile", "execFileSync", "execSync", "fork", "spawn", "spawnSync"]) {
  childProcess[name] = () => {
    record({ channel: name });
    throw new Error(`Unexpected child process: ${name}`);
  };
}

const int16 = (value) => Buffer.from([value >> 8, value & 255]);
const int32 = (value) => {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(value);
  return bytes;
};
const cstring = (value) => Buffer.from(`${value}\0`);
const message = (type, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(type), int32(body.length + 4), body]);
};
const READY = message("Z", Buffer.from("I"));
const isBoolean = (value) => value === true || value === false;

/** The catalog type a fixture value stands for: bool, int4 or text. */
function typeOid(value) {
  if (isBoolean(value)) return 16;
  return Number.isInteger(value) ? 23 : 25;
}

function fieldMessage(rows, name) {
  const sample = rows
    .map((row) => row[name])
    .find((value) => value !== null && value !== undefined);
  const oid = typeOid(sample);
  return Buffer.concat([
    cstring(name),
    int32(0),
    int16(0),
    int32(oid),
    int16(0),
    int32(0),
    int16(0),
  ]);
}

function valueMessage(value) {
  if (value === null || value === undefined) return int32(-1);
  const bytes = Buffer.from(isBoolean(value) ? String(value)[0] : String(value));
  return Buffer.concat([int32(bytes.length), bytes]);
}

function queryResponse(query) {
  record({ channel: "sql", query });
  if (fault === "database-error" && query !== "select 1;") {
    const fields = ["SERROR", "C42P01", "Mrefused for the password fictional", ""].map(cstring);
    return Buffer.concat([message("E", ...fields), READY]);
  }
  const rows = query === "select 1;" ? [{ "?column?": 1 }] : answerQuery(query);
  const names = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return Buffer.concat([
    message("T", int16(names.length), ...names.map((name) => fieldMessage(rows, name))),
    ...rows.map((row) =>
      message("D", int16(names.length), ...names.map((name) => valueMessage(row[name]))),
    ),
    message("C", cstring(`SELECT ${rows.length}`)),
    READY,
  ]);
}

/** Answers one connection: the TLS request, the startup message, then simple queries. */
function serveDatabase(socket, address) {
  let phase = "tls";
  let open = true;
  const send = (data) => process.nextTick(() => socket.emit("data", data));
  const close = (failed) => {
    if (!open) return;
    open = false;
    record({ channel: "close", url: address });
    process.nextTick(() => socket.emit("close", failed));
  };
  Object.defineProperty(socket, "readyState", { get: () => (open ? "open" : "closed") });
  socket.write = (data) => {
    if (phase === "tls") {
      phase = "startup";
      send(Buffer.from("S"));
    } else if (phase === "startup") {
      phase = "ready";
      send(Buffer.concat([message("R", int32(0)), READY]));
    } else {
      for (let at = 0; at < data.length; at += 1 + data.readInt32BE(at + 1)) {
        const type = String.fromCodePoint(data[at]);
        if (type !== "Q") throw new Error(`Unexpected database message: ${type}`);
        send(queryResponse(data.toString("utf8", at + 5, at + data.readInt32BE(at + 1))));
      }
    }
    return true;
  };
  socket.end = () => close(false);
  socket.destroy = () => close(false);
  socket.fail = (error) => {
    socket.emit("error", error);
    close(true);
  };
  process.nextTick(() => socket.emit("connect"));
}

Socket.prototype.connect = function connect(port, host) {
  const address = `${host}:${port}`;
  record({ channel: "socket", url: address });
  if (!/\.supabase\.(?:co|com)$/.test(host)) throw new Error("Unexpected network connection");
  serveDatabase(this, address);
  return this;
};
tls.connect = ({ socket, servername, rejectUnauthorized, ca }) => {
  record({ channel: "tls", url: servername, rejectUnauthorized, ca });
  process.nextTick(() => {
    if (fault === "untrusted-certificate") {
      socket.fail(Object.assign(new Error("untrusted"), { code: "SELF_SIGNED_CERT_IN_CHAIN" }));
    } else {
      socket.emit("secureConnect");
    }
  });
  return socket;
};
syncBuiltinESMExports();
