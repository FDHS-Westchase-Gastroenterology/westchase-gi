import "server-only";

import type { JsonObject } from "@/platform/json";

import { connectAs } from "./clients";
import type { Connect } from "./clients";
import { logFailure, MedplumFailure } from "./failure";
import { extInteger, extString, refTo, withExtensions } from "./fhir";
import { SYSTEM } from "./names";
import { Transaction } from "./transaction";

/* Proof of who looked at patient data. It is written by an identity that can only add to it, and
   it is stored before anything is shown: a page whose evidence could not be kept shows nothing.
   It never says what was searched for, or whom a list named. */

export interface Access {
  /** What was looked at, such as `request.read` or `requests.list`. */
  readonly action: string;
  /** The one record it was, when it was one: a search or a list names none. */
  readonly about?: string;
  /** How much a search or a list showed. */
  readonly count?: number;
  /** Set for what the activity log lists too, such as a printed packet, with its facts. */
  readonly activity?: JsonObject;
}

export async function recordAccess(
  actorId: string,
  { action, about, count, activity }: Access,
  { connect = connectAs, now = new Date() }: { connect?: Connect; now?: Date } = {},
): Promise<void> {
  const tx = new Transaction();
  tx.create({
    resourceType: "AuditEvent",
    type: { system: SYSTEM.audit, code: activity === undefined ? "access" : "business" },
    subtype: [{ system: SYSTEM.action, code: action }],
    action: about === undefined ? "E" : "R",
    recorded: now.toISOString(),
    outcome: "0",
    agent: [
      { who: refTo("Practitioner", actorId), requestor: true },
      { who: { identifier: { system: SYSTEM.executor, value: "access-audit" } }, requestor: false },
    ],
    source: { observer: { identifier: { system: SYSTEM.executor, value: "portal" } } },
    ...(about === undefined ? {} : { entity: [{ what: { reference: about } }] }),
    ...withExtensions([
      ...extInteger("result-count", count ?? null),
      ...extString("details", activity === undefined ? null : JSON.stringify(activity)),
    ]),
  });
  try {
    await tx.commit(await connect("access-audit"));
  } catch (error) {
    logFailure("access evidence", error);
    // An extra entry for a page nobody saw is harmless; a page without its entry is not.
    throw new MedplumFailure("unavailable");
  }
}
