import { createHash } from "node:crypto";

import { asJsonArray, asJsonObject } from "@/platform/json";
import type { Json, JsonObject } from "@/platform/json";
import { LEGACY_EPOCH } from "@/platform/medplum/command-signature";
import { toReceipt } from "@/platform/medplum/receipt";
import type { Effect } from "@/platform/medplum/receipt";

import type { Crosswalk } from "../crosswalk";
import { inSteps } from "../engine";
import type { Move, Step, Unit } from "../engine";
import { instant } from "../schema";
import type { Row } from "../schema";

/* The proof of commands the former portal carried out. A key that was used there is never used
   again here: whoever sends it once more is told so, and nothing happens twice. No answer comes
   along, because an answer names records by the ids they had. A change to one day's hours also
   keeps what its Undo needs. */

interface FormerReceipt {
  readonly family: string;
  /** Who gave the command, by account or by address. */
  readonly account: string | null;
  readonly address: string | null;
  readonly key: string;
  readonly fingerprint: string;
  readonly action: string;
  readonly at: string;
  readonly changeId?: string;
  readonly undoes?: string | null;
  readonly facts?: Json;
  readonly effects?: readonly Effect[];
}

/** A change id for a command the former portal gave none: the same one in every run. */
function changeIdOf({ family, key }: Pick<FormerReceipt, "family" | "key">): string {
  const digest = createHash("sha256").update(`${family}/${key}`).digest("hex");
  const variant = ["4", digest.slice(13, 16), "8", digest.slice(17, 20)];
  const [version, middle, reserved, more] = variant;
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${version}${middle}-${reserved}${more}-${digest.slice(20, 32)}`;
}

const DAY_HOURS = "set_provider_day_hours";

const listOf = (value: Json | undefined): readonly JsonObject[] =>
  (asJsonArray(value) ?? []).map((item) => asJsonObject(item) ?? {});
const officeOf = ({ locationId }: JsonObject, ids: Crosswalk): string | null =>
  typeof locationId === "string" ? ids.get("Location", locationId) : null;
const idOf = ({ id }: JsonObject): string => (typeof id === "string" ? id : "");

/** What the Undo of a change to one day's hours puts back, and what it takes away. */
function dayHours(
  change: Row<"scheduling_changes">,
  { source, ids }: Move,
): Pick<FormerReceipt, "effects" | "facts"> {
  const { before_record: before, after_record: after } = change;
  const following = new Set(
    source.rows("provider_hours").flatMap((row) => (row.follows_office ? [row.id] : [])),
  );
  const former = new Map(listOf(before?.exceptions).map((item) => [idOf(item), item]));
  const kept = new Set(listOf(after.exceptions).map((item) => idOf(item)));
  const day = asJsonObject(after.dayHours);
  return {
    facts: {
      entity: "provider",
      id: ids.get("Practitioner", change.entity_id),
      version: change.version,
      before: {
        hours: listOf(before?.hours).map((row) => ({
          ...row,
          locationId: officeOf(row, ids),
          followsOffice: following.has(idOf(row)),
        })),
        exceptions: [...former.values()]
          .filter((item) => !kept.has(idOf(item)))
          .map((item) => ({
            ...item,
            locationId: officeOf(item, ids),
            startsAt: instant.parse(item.startsAt),
            endsAt: instant.parse(item.endsAt),
          })),
      },
      after: { dayHours: { scope: day?.scope ?? null, date: day?.date ?? null } },
    },
    effects: [...kept]
      .filter((id) => !former.has(id))
      .flatMap((id) => ids.find("Slot", id) ?? [])
      .map((id) => ({ reference: `Slot/${id}`, priorVersion: null })),
  };
}

function collect(move: Move): readonly FormerReceipt[] {
  const { source } = move;
  const changes = new Map(source.rows("scheduling_changes").map((row) => [row.id, row]));
  const givers = new Map(
    source
      .rows("request_transitions")
      .map((row) => [`${row.request_id}:${row.idempotency_key}`, row.actor_email]),
  );
  const own = (row: {
    readonly actor_id: string;
    readonly idempotency_key: string;
    readonly fingerprint: string;
    readonly created_at: string;
  }) => ({
    account: row.actor_id,
    address: null,
    key: row.idempotency_key,
    fingerprint: row.fingerprint,
    at: row.created_at,
  });
  return [
    ...source.rows("scheduling_command_receipts").map((row): FormerReceipt => {
      const change = changes.get(row.change_id);
      const command = change?.command ?? "unknown";
      return {
        ...own(row),
        family: "scheduling",
        action: `${change?.entity === "appointment" ? "appointment" : "scheduling"}.${command}`,
        changeId: row.change_id,
        undoes: change?.compensates_change_id ?? null,
        ...(change?.command === DAY_HOURS ? dayHours(change, move) : {}),
      };
    }),
    ...source
      .rows("patient_command_receipts")
      .map((row): FormerReceipt => ({ ...own(row), family: "patient", action: "patient.command" })),
    ...source.rows("clinical_command_receipts").map((row): FormerReceipt => ({
      ...own(row),
      family: "clinical",
      action: `clinical.${row.command}`,
    })),
    ...source
      .rows("patient_billing_receipts")
      .map((row): FormerReceipt => ({ ...own(row), family: "billing", action: "billing.command" })),
    ...source.rows("request_command_receipts").map((row): FormerReceipt => ({
      family: "request",
      account: null,
      address: givers.get(`${row.request_id}:${row.idempotency_key}`) ?? null,
      key: `${move.ids.get("Task", row.request_id)}:${row.idempotency_key}`,
      fingerprint: row.fingerprint,
      action: "request.workflow_command",
      at: row.created_at,
    })),
    ...source.rows("staff_request_receipts").map((row): FormerReceipt => ({
      family: "staff-request",
      account: null,
      address: row.actor_email,
      key: row.idempotency_key,
      fingerprint: row.payload_fingerprint,
      action: "request.create",
      at: row.created_at,
    })),
  ];
}

export const receipts: Unit = {
  name: "receipts",
  steps: (move) =>
    inSteps(collect(move), 200).map((batch): Step => (tx) => {
      for (const { family, account, address, key, fingerprint, ...receipt } of batch) {
        const author = move.people.idOf(account) ?? move.people.idOf(address);
        tx.create(
          toReceipt({
            scope: { family, actor: author ?? address ?? "unknown", key },
            author,
            signature: { epoch: LEGACY_EPOCH, digest: fingerprint },
            action: receipt.action,
            changeId: receipt.changeId ?? changeIdOf({ family, key }),
            answer: null,
            owns: () => false,
            effects: receipt.effects ?? [],
            facts: receipt.facts,
            undoes: receipt.undoes ?? null,
            at: receipt.at,
          }),
        );
      }
    }),
};
