import { createHash, randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";

import {
  normalizeRequestState,
  presentationStatus,
  REQUEST_STATES,
  REQUEST_STATUSES,
} from "../src/domains/requests/contract/workflow.ts";
import { orderQueueRows } from "../src/domains/requests/server/queue-attention.ts";
import { readRequestWorklist } from "../src/domains/requests/server/worklist.ts";
import {
  assertGenerated,
  digest,
  scopeBlockers,
  scopeSnapshot,
  seedRows,
} from "./dev-patients-store.mjs";
import { countsFromEnv, generatePatients, PORTAL_REVIEW_COUNTS } from "./dev-patients.mjs";

function scenarioCounts(profile, env) {
  if (profile === "portal-review") return { ...PORTAL_REVIEW_COUNTS };
  if (profile === "custom") return countsFromEnv(env);
  throw new Error("Unknown profile; choose portal-review or custom");
}

function seededRandom(seed) {
  let state = createHash("sha256").update(seed).digest().readUInt32LE(0);
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function generateScenario(profile, env, seed, now) {
  if (!Number.isFinite(now.getTime())) throw new Error("Invalid reference clock");
  const id = (index) => {
    const hex = createHash("sha256")
      .update(`${seed}:${now.toISOString()}:${String(index)}`)
      .digest("hex");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  };
  return generatePatients(scenarioCounts(profile, env), now, seededRandom(seed), id);
}

function materializeScenario(scenario) {
  const ids = new Map(scenario.requests.map((row) => [row.id, randomUUID()]));
  return {
    requests: scenario.requests.map((row) => ({ ...row, id: ids.get(row.id) })),
    events: scenario.events.map((row) => ({ ...row, request_id: ids.get(row.request_id) })),
  };
}

export function summarizeRequests(requests, now, audit = []) {
  const stored = Object.fromEntries(REQUEST_STATES.map((state) => [state, 0]));
  const displayed = { New: 0, "Call Again": 0, Scheduled: 0, Closed: 0 };
  const labels = { new: "New", contacted: "Call Again", scheduled: "Scheduled", closed: "Closed" };
  const rows = requests.map((row) => {
    const state = normalizeRequestState(row.status);
    if (!state) throw new Error("Unknown stored request state");
    stored[state] += 1;
    const status = presentationStatus(state);
    displayed[labels[status]] += 1;
    return { ...row, status };
  });
  const attention = {};
  const activity = new Map();
  for (const row of audit) {
    if (
      row.entity === "requests" &&
      (!activity.has(row.entity_id) || Date.parse(row.at) > Date.parse(activity.get(row.entity_id)))
    )
      activity.set(row.entity_id, row.at);
  }
  for (const row of orderQueueRows(rows, activity, now))
    attention[row.bucket] = (attention[row.bucket] ?? 0) + 1;
  return { total: requests.length, stored, displayed, attention };
}

async function compareWorklist(readPage, requests) {
  const items = [];
  const counts = Object.fromEntries(
    REQUEST_STATUSES.map((status) => [
      status,
      requests.filter((row) => presentationStatus(normalizeRequestState(row.status)) === status)
        .length,
    ]),
  );
  let offset = 0;
  while (true) {
    const outcome = await readPage({ offset, limit: 200 });
    if (!outcome.ok) throw new Error(`App worklist read failed: ${outcome.code}`);
    if (outcome.total !== requests.length)
      throw new Error("App worklist total differs from database");
    if (digest(outcome.counts) !== digest(counts))
      throw new Error("App worklist status counts differ from database");
    items.push(...outcome.items);
    if (outcome.nextOffset === null) break;
    if (outcome.nextOffset <= offset || items.length > requests.length)
      throw new Error("App worklist pagination did not advance");
    offset = outcome.nextOffset;
  }
  const projected = (rows) =>
    rows
      .map((row) => ({
        id: row.id,
        status: presentationStatus(normalizeRequestState(row.status)),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  if (digest(projected(items)) !== digest(projected(requests)))
    throw new Error("App worklist membership or statuses differ from database");
  return { checked: true, total: items.length };
}

async function verifyAppRead(target, store, requests, env, now) {
  if (!env.PORTAL_SEED_ADMIN_EMAIL)
    throw new Error("App verification requires PORTAL_SEED_ADMIN_EMAIL");
  const staff = await store.rows(
    "staff_profiles",
    `email=eq.${encodeURIComponent(env.PORTAL_SEED_ADMIN_EMAIL)}`,
  );
  const actor = staff.find((row) => row.active && row.onboarded_at && row.role === "admin");
  if (!actor) throw new Error("App verification requires an active, onboarded seed admin");
  const db = createClient(target.url, target.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    serverReadModel: await compareWorklist(
      (input) => readRequestWorklist({ id: actor.user_id }, input, now, db),
      requests,
    ),
  };
}

function requireUnblocked(snapshot) {
  const blockers = scopeBlockers(snapshot);
  if (blockers.length) throw new Error(blockers.join("; "));
}

function assertPreserved(snapshot, journal) {
  const excluded = [...journal.oldIds, ...journal.generated.requests.map((row) => row.id)];
  if (digest(scopeSnapshot(snapshot, excluded, false)) !== journal.preservedDigest) {
    throw new Error(
      "Non-seed requests or their related records changed during the operation; review before recovery",
    );
  }
}

export async function verifyFixtures(context, snapshot, expected) {
  const { now, env, target, store } = context;
  requireUnblocked(snapshot);
  const requests = seedRows(snapshot);
  const counts = summarizeRequests(requests, now);
  if (digest(counts) !== digest(summarizeRequests(expected.requests, now)))
    throw new Error(
      "Fixture counts or attention buckets differ from the selected profile and clock",
    );
  const ids = requests.map((row) => row.id);
  const scope = scopeSnapshot(snapshot, ids, true);
  for (const row of requests) {
    const events = scope.request_events.filter((event) => event.request_id === row.id);
    const created = events.filter((event) => event.type === "created");
    if (created.length !== 1 || Date.parse(created[0].created_at) !== Date.parse(row.created_at))
      throw new Error("Fixture creation history is incomplete");
    if (
      events.some(
        (event) =>
          Date.parse(event.created_at) < Date.parse(row.created_at) ||
          Date.parse(event.created_at) > now.getTime(),
      )
    )
      throw new Error("Fixture history timestamps are inconsistent");
    if (
      row.status === "contacted" &&
      !events.some(
        (event) =>
          (event.type === "contact_attempt" &&
            Date.parse(event.meta.follow_up_at) === Date.parse(row.follow_up_at)) ||
          (event.type === "contact_attempt" &&
            event.meta.follow_up_at === null &&
            row.follow_up_at === null),
      )
    )
      throw new Error("Fixture callback history is incomplete");
    if (
      row.status === "booked" &&
      !(row.record_handoff_at && Date.parse(row.appointment_at) > now.getTime())
    )
      throw new Error("Scheduled fixture lacks a future appointment and record handoff");
    if (row.status === "closed" && !(row.closed_at && row.closure_reason))
      throw new Error("Closed fixture lacks closure metadata");
  }
  return {
    counts,
    children: Object.fromEntries(
      Object.entries(scope)
        .filter(([table]) => table !== "requests")
        .map(([table, rows]) => [table, rows.length]),
    ),
    app: await verifyAppRead(target, store, snapshot.requests, env, now),
  };
}

async function retireAndVerify(context, journal) {
  const { store, state } = context;
  const snapshot = await store.snapshot(journal.oldIds);
  requireUnblocked(snapshot);
  assertGenerated(snapshot, journal.generated);
  assertPreserved(snapshot, journal);
  const remainingIds = snapshot.requests
    .filter((row) => journal.oldIds.includes(row.id))
    .map((row) => row.id);
  if (
    digest(scopeSnapshot(snapshot, remainingIds, true)) !==
    digest(scopeSnapshot(journal.before, remainingIds, true))
  )
    throw new Error("Previous fixtures changed after staging; preserve and review before recovery");
  journal.phase = "retiring";
  state.save(journal);
  await store.remove(remainingIds);
  const after = await store.snapshot(journal.oldIds);
  assertGenerated(after, journal.generated);
  assertPreserved(after, journal);
  const leftover = scopeSnapshot(after, journal.oldIds, true);
  if (Object.values(leftover).some((rows) => rows.length))
    throw new Error("Previous fixture children remain; inspect the recovery journal");
  const verification = await verifyFixtures(context, after, journal.generated);
  const receipt = {
    target: context.target.url,
    profile: journal.profile,
    seed: journal.seed,
    referenceClock: journal.referenceClock,
    completed: new Date().toISOString(),
    preservationChecked: true,
    retiredRequests: journal.oldIds.length,
    ...verification,
  };
  state.saveReceipt(receipt);
  state.clear();
  return receipt;
}

async function rollbackStaging(context, journal) {
  const snapshot = await context.store.snapshot(journal.oldIds);
  if (digest(scopeSnapshot(snapshot, journal.oldIds, true)) !== digest(journal.before))
    throw new Error("Previous fixtures changed during staging; preserve both batches for review");
  assertGenerated(snapshot, journal.generated, true);
  const newIds = journal.generated.requests.map((row) => row.id);
  await context.store.remove(newIds);
  const after = await context.store.snapshot(newIds);
  if (Object.values(scopeSnapshot(after, newIds, true)).some((rows) => rows.length))
    throw new Error("Staged fixture cleanup is incomplete");
  context.state.clear();
  return { recovered: "Rolled back the incomplete staged batch; previous fixtures preserved" };
}

export async function regenerateFixtures(context, scenario) {
  const { store, state, options, now } = context;
  const release = state.acquire();
  try {
    if (state.pending())
      throw new Error(`Interrupted operation: use recover with ${state.journalPath}`);
    const snapshot = await store.snapshot();
    requireUnblocked(snapshot);
    // Prove the app can read this target before staging any new records.
    await verifyAppRead(context.target, store, snapshot.requests, context.env, now);
    const oldIds = seedRows(snapshot).map((row) => row.id);
    const generated = materializeScenario(scenario);
    const journal = {
      target: context.target.url,
      phase: "staging",
      profile: options.profile,
      seed: options.seed,
      referenceClock: now.toISOString(),
      oldIds,
      generated,
      before: scopeSnapshot(snapshot, oldIds, true),
      preservedDigest: digest(scopeSnapshot(snapshot, oldIds, false)),
    };
    state.save(journal);
    try {
      await store.insert("requests", generated.requests);
      await store.insert("request_events", generated.events);
      return await retireAndVerify(context, journal);
    } catch (error) {
      if (journal.phase === "staging") {
        try {
          await rollbackStaging(context, journal);
        } catch {
          throw new Error(
            `Fixture operation interrupted; records preserved for recover. Journal: ${state.journalPath}`,
          );
        }
      }
      throw error;
    }
  } finally {
    release();
  }
}

export async function recoverFixtures(context) {
  const release = context.state.acquire(true);
  try {
    if (!context.state.pending())
      return { recovered: "No pending journal; stale lock cleared if present" };
    const journal = context.state.read();
    if (journal.target !== context.target.url)
      throw new Error("Recovery target differs from journal");
    if (journal.phase === "staging") return await rollbackStaging(context, journal);
    if (journal.phase !== "retiring")
      throw new Error("Unknown recovery phase; preserve journal for review");
    return await retireAndVerify({ ...context, now: new Date(journal.referenceClock) }, journal);
  } finally {
    release();
  }
}
