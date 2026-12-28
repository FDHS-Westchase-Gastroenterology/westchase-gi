import "server-only";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { MAINTAINER_OPERATIONS } from "@/domains/website/contract/maintainer-operation";
import {
  codeOf,
  extCode,
  extInstant,
  extString,
  idFrom,
  instantIn,
  recordCode,
  refTo,
  stringIn,
} from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { RECORD, SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";

/* A change to who can change the website, written down before GitHub is asked for it. GitHub is
   outside every transaction, so an answer can be lost: the record then stays open, and is closed
   by what GitHub lists later, never by a guess. */

const githubId = z.coerce.number().int().positive();

const changeSchema = z.object({
  operation: z.enum(MAINTAINER_OPERATIONS),
  /** The GitHub account it is about. */
  target: z.object({ userId: githubId, login: z.string().min(1) }),
  /** The invitation that is cancelled. */
  invitationId: githubId.nullable(),
  state: z.enum(["pending", "succeeded", "failed", "unconfirmed"]),
  /** The administrator who asked. */
  requestedBy: z.string().min(1),
  requestedAt: z.iso.datetime(),
});
export type MaintainerChange = Readonly<z.output<typeof changeSchema>>;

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

const textOf = (id: number | null) => (id === null ? null : String(id));

export const toChange = (change: MaintainerChange, current?: Stored<Basic>): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.externalIntent),
  author: refTo("Practitioner", change.requestedBy),
  extension: [
    ...extCode("change-kind", change.operation),
    ...extCode("change-state", change.state),
    ...extString("target-login", change.target.login),
    ...extString("target-id", textOf(change.target.userId)),
    ...extString("invitation-id", textOf(change.invitationId)),
    ...extInstant("requested-at", change.requestedAt),
  ],
});

/** What a record says, or an error for one that is not whole: nothing may be made of that. */
export const fromChange = (record: Stored<Basic>): StoredChange => ({
  id: record.id,
  record,
  ...changeSchema.parse({
    operation: codeOf(record, "change-kind"),
    target: { userId: stringIn(record, "target-id"), login: stringIn(record, "target-login") },
    invitationId: stringIn(record, "invitation-id"),
    state: codeOf(record, "change-state"),
    requestedBy: idFrom(record.author, "Practitioner"),
    requestedAt: instantIn(record, "requested-at"),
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
