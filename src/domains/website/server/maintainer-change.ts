import "server-only";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { MAINTAINER_OPERATIONS } from "@/domains/website/contract/maintainer-operation";
import { extString, idFrom, recordCode, refTo, stringIn } from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { RECORD, SYSTEM } from "@/platform/medplum/names";
import { code, fields, instant, native, orNull, text } from "@/platform/medplum/record-fields";
import type { Field, RecordOf } from "@/platform/medplum/record-fields";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";

/* A change to who can change the website, written down before GitHub is asked for it. GitHub is
   outside every transaction, so an answer can be lost: the record then stays open, and is closed
   by what GitHub lists later, never by a guess. */

/** GitHub's own number for something. It may be past what an `integer` holds. */
const githubId = (name: string): Field<number> => ({
  names: [name],
  schema: z.coerce.number().int().positive(),
  write: (id) => extString(name, String(id)),
  read: (record) => stringIn(record, name),
});

const changeFields = fields({
  operation: code("change-kind", z.enum(MAINTAINER_OPERATIONS)),
  state: code("change-state", z.enum(["pending", "succeeded", "failed", "unconfirmed"])),
  /** The GitHub account it is about. */
  target: fields({
    login: text("target-login", z.string().min(1)),
    userId: githubId("target-id"),
  }),
  /** The invitation that is cancelled. */
  invitationId: orNull(githubId("invitation-id")),
  requestedAt: instant("requested-at"),
  /** The administrator who asked. */
  requestedBy: native(z.string().min(1)),
});
export type MaintainerChange = RecordOf<typeof changeFields>;

export type StoredChange = MaintainerChange & {
  readonly id: string;
  readonly record: Stored<Basic>;
};

/** What the activity log calls each of them. */
export const CHANGE_ACTIONS = {
  invite: AUDIT_ACTIONS.MAINTAINERS_INVITE,
  cancel_invitation: AUDIT_ACTIONS.MAINTAINERS_CANCEL,
  revoke: AUDIT_ACTIONS.MAINTAINERS_REVOKE,
} as const satisfies Record<MaintainerChange["operation"], string>;

export const toChange = (change: MaintainerChange, current?: Stored<Basic>): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.externalIntent),
  author: refTo("Practitioner", change.requestedBy),
  extension: changeFields.write(change, current),
});

/** What a record says, or an error for one that is not whole: nothing may be made of that. */
export const fromChange = (record: Stored<Basic>): StoredChange => ({
  id: record.id,
  record,
  ...changeFields.schema.parse({
    ...changeFields.read(record),
    requestedBy: idFrom(record.author, "Practitioner"),
  }),
});

/** Changes nobody knows the end of yet, the oldest first. */
export async function readOpenChanges(reader: FhirReader): Promise<readonly StoredChange[]> {
  const { matches } = await reader.all("Basic", {
    code: token(SYSTEM.record, RECORD.externalIntent),
  });
  return matches
    .map((record) => fromChange(record))
    .filter(({ state }) => state === "pending" || state === "unconfirmed")
    .toSorted((a, b) => a.requestedAt.localeCompare(b.requestedAt));
}

/** Long enough that whoever asked for it is no longer waiting for GitHub. */
const IN_PROGRESS_MS = 2 * 60_000;

/** Whether the request that made it is over, so that only GitHub can still say how it ended. */
export const isLeftOpen = ({ state, requestedAt }: MaintainerChange, now: Date): boolean =>
  state === "unconfirmed" || now.getTime() - Date.parse(requestedAt) >= IN_PROGRESS_MS;
