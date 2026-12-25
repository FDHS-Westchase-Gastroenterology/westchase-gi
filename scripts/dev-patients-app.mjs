import { createClient } from "@supabase/supabase-js";

import {
  presentationStatus,
  normalizeRequestState,
  REQUEST_STATUSES,
} from "../src/lib/portal/requests/workflow/contracts.ts";
import { readRequestWorklist } from "../src/lib/portal/requests/worklist/service.ts";
import { digest } from "./dev-patients-store.mjs";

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
    const outcome = await readPage({ action: "page", offset, limit: 200 });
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

export async function verifyAppRead(target, store, requests, env, now) {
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
      (input) => readRequestWorklist(db, actor.user_id, input, now),
      requests,
    ),
  };
}
