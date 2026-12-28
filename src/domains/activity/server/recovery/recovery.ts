import "server-only";

import { createHash, randomUUID } from "node:crypto";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { CASE_KINDS, isReviewed } from "@/domains/activity/contract/recovery";
import type {
  CaseKind,
  RecoveryEntry,
  RecoveryLink,
  RecoveryList,
  ReviewResult,
} from "@/domains/activity/contract/recovery";
import { fromIntent } from "@/domains/staff/server/staff-command";
import { readStaffDirectory, staffDisplayName } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { isLeftOpen, readOpenChanges } from "@/domains/website/server/maintainer-change";
import { answerWithCode, failed, refuse } from "@/platform/medplum/command";
import { intentOf } from "@/platform/medplum/command-signature";
import { logFailure, MedplumFailure } from "@/platform/medplum/failure";
import { extensionsOf, identifierIn, idFrom, recordCode, refTo } from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { extensionUrl, IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import {
  code,
  fields,
  instant,
  native,
  orNull,
  text,
  whole,
} from "@/platform/medplum/record-fields";
import type { Field, RecordOf } from "@/platform/medplum/record-fields";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import { assertAdmin } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";
import { DAY_MS, MINUTE_MS } from "@/platform/time/practice-clock";

/* Recovery cases opened by reconciliation, plus overdue account and website changes awaiting
   external systems. */

export interface Finding {
  readonly kind: CaseKind;
  readonly about: readonly string[];
  readonly day?: string | null;
  readonly change?: { readonly handle: string; readonly family: string; readonly from: string };
}

const aboutField: Field<readonly string[]> = {
  names: ["case-about"],
  schema: z.array(z.string()).readonly(),
  write: (references) =>
    references.map((one) => ({
      url: extensionUrl("case-about"),
      valueReference: { reference: one },
    })),
  read: (record) => extensionsOf(record, "case-about").map((one) => one.valueReference?.reference),
};

const caseFields = fields({
  kind: code("case-kind", z.enum(CASE_KINDS)),
  state: code("case-state", z.enum(["closed", "open"])),
  about: aboutField,
  day: orNull(text("case-day", z.string())),
  handle: orNull(text("case-handle", z.string())),
  family: orNull(code("command-family", z.string())),
  from: orNull(text("case-from", z.string())),
  reference: text("case-reference", z.string().min(1)),
  foundAt: instant("found-at"),
  closedAt: orNull(instant("closed-at")),
  closedBy: native(z.string().nullable()),
  finding: native(z.string().min(1)),
});
type RecoveryCase = RecordOf<typeof caseFields>;
export type StoredCase = RecoveryCase & { readonly id: string; readonly record: Stored<Basic> };

/** The same trouble always has the same name, however often it is found. */
export const findingName = ({ kind, about, change }: Finding): string =>
  createHash("sha256")
    .update([kind, change?.handle ?? "", ...about.toSorted()].join("\n"))
    .digest("hex");

export const toCase = (found: RecoveryCase, current?: Stored<Basic>): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.recoveryCase),
  identifier: [{ system: IDENTIFIER.finding, value: found.finding }],
  ...(found.closedBy === null ? {} : { author: refTo("Practitioner", found.closedBy) }),
  extension: caseFields.write(found, current),
});

const fromCase = (record: Stored<Basic>): StoredCase => ({
  id: record.id,
  record,
  ...whole(caseFields.schema, {
    ...caseFields.read(record),
    closedBy: idFrom(record.author, "Practitioner"),
    finding: identifierIn(record.identifier, IDENTIFIER.finding),
  }),
});

export async function readCases(reader: FhirReader): Promise<readonly StoredCase[]> {
  const { matches } = await reader.all("Basic", {
    code: token(SYSTEM.record, RECORD.recoveryCase),
  });
  return matches.map((record) => fromCase(record));
}

/** The account worker runs every minute, so a change this old is not on its way any more. */
const OVERDUE_MS = 10 * MINUTE_MS;
/** How long a closed case is still shown. */
const SHOWN_MS = 30 * DAY_MS;

const LINKS: Readonly<Partial<Record<string, RecoveryLink["to"]>>> = {
  Task: "request",
  Patient: "patient",
};

function linksOf({ about, day }: StoredCase): readonly RecoveryLink[] {
  const records = about.flatMap((reference): RecoveryLink[] => {
    const [type, id] = reference.split("/");
    const to = LINKS[type];
    return to === undefined ? [] : [{ to, id }];
  });
  return day === null ? records : [{ to: "day", id: day }, ...records];
}

const nameOf = (staff: StaffDirectory, id: string) =>
  staff.emails.has(id) ? staffDisplayName(staff, { id }) : null;

const toEntry = (staff: StaffDirectory, one: StoredCase): RecoveryEntry => ({
  id: one.id,
  kind: one.kind,
  foundAt: one.foundAt,
  reference: one.reference,
  who: one.from === null ? null : nameOf(staff, one.from),
  family: one.family,
  links: linksOf(one),
  closes: isReviewed(one.kind) ? "by_review" : "by_itself",
  closed:
    one.closedAt === null
      ? null
      : { at: one.closedAt, by: one.closedBy === null ? null : nameOf(staff, one.closedBy) },
});

/** Changes that wait for Medplum's accounts or for GitHub, once they have waited too long. */
async function readWaiting(
  reader: FhirReader,
  staff: StaffDirectory,
  now: Date,
): Promise<readonly RecoveryEntry[]> {
  const [intents, changes] = await Promise.all([
    reader.all("Basic", { code: token(SYSTEM.record, RECORD.staffIntent) }),
    readOpenChanges(reader),
  ]);
  const waiting = { reference: null, family: null, closes: "by_itself", closed: null } as const;
  return [
    ...intents.matches.flatMap((record): RecoveryEntry[] => {
      const intent = fromIntent(record);
      if (intent === null) throw new MedplumFailure("integrity");
      const { id, state, requestedAt, memberId } = intent;
      const isWaiting = state === "pending" || state === "processing";
      if (!isWaiting || now.getTime() - Date.parse(requestedAt) < OVERDUE_MS) return [];
      const links = [{ to: "staff", id: null }] as const;
      return [
        {
          ...waiting,
          id,
          kind: "account_change_open",
          foundAt: requestedAt,
          who: nameOf(staff, memberId),
          links,
        },
      ];
    }),
    ...changes
      .filter((change) => isLeftOpen(change, now))
      .map(({ id, requestedAt, target }): RecoveryEntry => ({
        ...waiting,
        id,
        kind: "website_change_open",
        foundAt: requestedAt,
        who: target.login,
        links: [{ to: "software", id: null }],
      })),
  ];
}

async function loadRecovery(reader: FhirReader, now: Date) {
  const [cases, staff] = await Promise.all([readCases(reader), readStaffDirectory(reader)]);
  const waiting = await readWaiting(reader, staff, now);
  return { cases, staff, waiting };
}

const newestFirst = (a: RecoveryEntry, b: RecoveryEntry) => b.foundAt.localeCompare(a.foundAt);

/** Everything open, then what was closed in the last month, for an administrator. */
export async function readRecovery(
  actor: Actor,
  now: Date,
  reader?: FhirReader,
): Promise<RecoveryList> {
  assertAdmin(actor);
  return answerRead<RecoveryList>(actor, {
    action: "activity.recovery",
    reader,
    assemble: async (fhir) => {
      const { cases, staff, waiting } = await loadRecovery(fhir, now);
      const entries = [...cases.map((one) => toEntry(staff, one)), ...waiting].toSorted(
        newestFirst,
      );
      const recent = now.getTime() - SHOWN_MS;
      return {
        ok: true,
        entries: [
          ...entries.filter(({ closed }) => closed === null),
          ...entries.filter(({ closed }) => closed !== null && Date.parse(closed.at) >= recent),
        ],
      };
    },
    shows: () => null,
  });
}

/** How many need an administrator now, for Home; null when that could not be read. */
export async function countRecovery(reader: FhirReader, now: Date): Promise<number | null> {
  try {
    const { cases, waiting } = await loadRecovery(reader, now);
    return cases.filter(({ state }) => state === "open").length + waiting.length;
  } catch (error) {
    logFailure("recovery count", error);
    return null;
  }
}

const reviewSchema = z.strictObject({ caseId: z.uuid() });
const resultSchema = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({
    ok: z.literal(false),
    code: z.enum(["forbidden", "not_found", "pending", "unavailable"]),
  }),
]);

/** Closes a case nothing can put right any more, once an administrator has dealt with it. */
export async function reviewCase(
  actor: Pick<Actor, "id">,
  input: z.input<typeof reviewSchema>,
): Promise<ReviewResult> {
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return failed("not_found");
  const { caseId } = parsed.data;
  return answerWithCode({
    identity: "settings",
    family: "recovery",
    actor: { kind: "staff", id: actor.id },
    key: randomUUID(),
    intent: intentOf({ label: "recovery-command" }, actor, { kind: "review", caseId }),
    reply: resultSchema,
    allow: (member) => member?.role === "admin",
    refusals: { forbidden: "forbidden", conflict: "unavailable" },
    decide: async ({ reader, tx, now }) => {
      const record = await reader.read("Basic", caseId);
      const found = record === null ? null : fromCase(record);
      if (found === null || !isReviewed(found.kind)) return refuse("not_found");
      if (found.state === "closed") return { refuse: { ok: true } };
      const closed = {
        state: "closed",
        closedAt: now.toISOString(),
        closedBy: actor.id,
      } as const;
      tx.update(found.record, toCase({ ...found, ...closed }, found.record));
      return {
        answer: { ok: true },
        audit: {
          action: AUDIT_ACTIONS.RECOVERY_REVIEW,
          effect: "U",
          about: [`Basic/${caseId}`],
          details: { kind: found.kind },
        },
      };
    },
  });
}
