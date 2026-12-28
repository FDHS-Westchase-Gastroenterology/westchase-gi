import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { isReviewed } from "@/domains/activity/contract/recovery";
import type {
  RecoveryEntry,
  RecoveryLink,
  RecoveryList,
  ReviewResult,
} from "@/domains/activity/contract/recovery";
import {
  authorEmail,
  displayNameOrEmail,
  readStaffDirectory,
} from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { fromIntent } from "@/domains/staff/server/staff-intent";
import { isLeftOpen, readOpenChanges } from "@/domains/website/server/maintainer-change";
import { answerCommand } from "@/platform/medplum/command";
import { logFailure, MedplumFailure } from "@/platform/medplum/failure";
import { RECORD, SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import { assertAdmin } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";
import { MINUTE_MS } from "@/platform/time/practice-clock";

import { fromCase, readCases, toCase } from "./recovery-case";
import type { StoredCase } from "./recovery-case";

/* What needs an administrator: the cases the reconciliation job opened, and the changes to staff
   accounts and to website access that nobody has heard the end of. */

/** The account worker runs every minute, so a change this old is not on its way any more. */
const OVERDUE_MS = 10 * MINUTE_MS;
/** How long a closed case is still shown. */
const SHOWN_MS = 30 * 24 * 60 * MINUTE_MS;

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
  staff.emails.has(id) ? displayNameOrEmail(staff.names, authorEmail(staff, { id })) : null;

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
      const who = nameOf(staff, memberId);
      const links = [{ to: "staff", id: null }] as const;
      return [{ ...waiting, id, kind: "account_change_open", foundAt: requestedAt, who, links }];
    }),
    ...changes
      .filter((change) => isLeftOpen(change, now))
      .map(({ id, requestedAt, target }): RecoveryEntry => {
        const links = [{ to: "software", id: null }] as const;
        const kind = "website_change_open";
        return { ...waiting, id, kind, foundAt: requestedAt, who: target.login, links };
      }),
  ];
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
      const [cases, staff] = await Promise.all([readCases(fhir), readStaffDirectory(fhir)]);
      const entries = [
        ...cases.map((one) => toEntry(staff, one)),
        ...(await readWaiting(fhir, staff, now)),
      ].toSorted(newestFirst);
      const recent = now.getTime() - SHOWN_MS;
      return {
        ok: true,
        entries: [
          ...entries.filter(({ closed }) => closed === null),
          ...entries.filter(({ closed }) => closed !== null && Date.parse(closed.at) >= recent),
        ],
      };
    },
    // They point at records and show nothing that is in them.
    shows: () => null,
  });
}

/** How many need an administrator now, for Home; null when that could not be read. */
export async function countRecovery(reader: FhirReader, now: Date): Promise<number | null> {
  try {
    const [cases, staff] = await Promise.all([readCases(reader), readStaffDirectory(reader)]);
    const waiting = await readWaiting(reader, staff, now);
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
const refused = (code: Extract<ReviewResult, { ok: false }>["code"]) =>
  ({ ok: false, code }) as const;

/** Closes a case nothing can put right any more, once an administrator has dealt with it. */
export async function reviewCase(
  actor: Pick<Actor, "id">,
  input: z.input<typeof reviewSchema>,
): Promise<ReviewResult> {
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return refused("not_found");
  const { caseId } = parsed.data;
  return answerCommand<ReviewResult>(
    {
      identity: "settings",
      family: "recovery",
      actor: { kind: "staff", id: actor.id },
      key: randomUUID(),
      intent: {
        signing: { label: "recovery-command" },
        fields: () => ({ actorId: actor.id, command: { kind: "review", caseId } }),
      },
      reply: resultSchema,
      allow: (member) => member?.role === "admin",
      refusals: { forbidden: refused("forbidden"), conflict: refused("unavailable") },
      decide: async ({ reader, tx, now }) => {
        const record = await reader.read("Basic", caseId);
        const found = record === null ? null : fromCase(record);
        if (found === null || !isReviewed(found.kind)) return { refuse: refused("not_found") };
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
    },
    { pending: refused("pending"), unavailable: refused("unavailable") },
  );
}
