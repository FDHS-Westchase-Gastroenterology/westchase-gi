import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { isReviewed } from "@/domains/activity/contract/recovery";
import { COMMIT_WINDOW_MS, runCommand } from "@/platform/medplum/command";
import type { CommandState, Decision } from "@/platform/medplum/command";
import { IDENTIFIER } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import { checkpoints } from "@/platform/store/checkpoints";
import { operationLedger } from "@/platform/store/operations";
import type { Operation } from "@/platform/store/operations";
import { HOUR_MS, MINUTE_MS } from "@/platform/time/practice-clock";

import { checkCalendar } from "./calendar-checks";
import { checkEvidence } from "./evidence-checks";
import { findingName, readCases, toCase } from "./recovery-case";
import type { Finding, StoredCase } from "./recovery-case";

/* The reconciliation job. It finds out what became of changes that were cut off, and looks for
   records that do not agree. It records what it finds as cases and corrects nothing: it cannot
   know who meant what, and a visit is never cancelled by a machine.

   The whole sweep is one guarded command. That is what makes "nothing was saved" a proof and not
   a guess: a change still on its way was decided under an earlier practice revision, and once
   the sweep has replaced that revision the change can only fail. */

const FAMILY = "reconciliation";
const CHECKPOINT = "reconciliation";
const DAY_MS = 24 * HOUR_MS;
/** Past the time any command may still be saved, by clocks that may be a minute apart. */
const ABANDONED_MS = COMMIT_WINDOW_MS + MINUTE_MS;
/** How far a sweep looks behind the one before it, for clocks that disagree. */
const MARGIN_MS = HOUR_MS;
/** How far back the first sweep looks, and one after a long time off. */
const FARTHEST_MS = 30 * DAY_MS;
/** So many cases fit into one transaction. The rest are found again next time. */
const MOST = 40;

const sweptSchema = z.object({
  /** The random codes of the cases that were opened, for the alerts about them. */
  opened: z.array(z.string()).readonly(),
  closed: z.number().int(),
  /** The cut-off changes whose outcome is proven now. */
  settled: z.array(z.string()).readonly(),
  /** Whether there was more than fits into one sweep. */
  isPartial: z.boolean(),
});
export type Swept = Readonly<z.output<typeof sweptSchema>>;

/** The changes among these that left their proof, by handle. */
async function savedAmong(
  { reader }: Pick<CommandState, "reader">,
  handles: readonly string[],
): Promise<ReadonlySet<string>> {
  if (handles.length === 0) return new Set();
  const { matches } = await reader.all("Basic", {
    identifier: handles.map((handle) => token(IDENTIFIER.receipt, handle)).join(","),
  });
  const receipts = matches.flatMap(({ identifier = [] }) =>
    identifier.flatMap(({ system, value }) =>
      system === IDENTIFIER.receipt && value !== undefined ? [value] : [],
    ),
  );
  return new Set(receipts);
}

const unsaved = ({ handle, family, member }: Operation): Finding => ({
  kind: "command_unsaved",
  about: [],
  change: { handle, family, from: member },
});

/** Opens a case for what was found, or again for one that had closed itself. */
function open(tx: CommandState["tx"], found: Finding, known: StoredCase | undefined, at: string) {
  const reference = randomUUID();
  const next = {
    kind: found.kind,
    about: found.about,
    day: found.day ?? null,
    handle: found.change?.handle ?? null,
    family: found.change?.family ?? null,
    from: found.change?.from ?? null,
    foundAt: at,
    reference,
    state: "open" as const,
    closedAt: null,
    closedBy: null,
    finding: findingName(found),
  };
  if (known === undefined) {
    return { reference, record: tx.create({ ...toCase(next), id: undefined }) };
  }
  tx.update(known.record, toCase(next, known.record));
  return { reference, record: `Basic/${known.id}` };
}

async function decide(
  { reader, tx, now }: CommandState,
  cutOff: readonly Operation[],
  since: Date,
): Promise<Decision<Swept>> {
  const cases = await readCases(reader);
  const pending = cases.filter(({ state }) => state === "open");
  const named = pending.filter(({ kind }) => !isReviewed(kind)).flatMap(({ about }) => about);
  const [saved, calendar, evidence] = await Promise.all([
    savedAmong({ reader }, [
      ...cutOff.map(({ handle }) => handle),
      ...pending.flatMap(({ handle }) => handle ?? []),
    ]),
    checkCalendar(reader, { since: now.getTime() - DAY_MS, named }),
    checkEvidence(reader, since),
  ]);
  const lost = cutOff.filter(({ handle }) => !saved.has(handle)).map(unsaved);
  const found = new Map(
    [...lost, ...calendar, ...evidence].map((one) => [findingName(one), one] as const),
  );
  const known = new Map(cases.map((one) => [one.finding, one] as const));
  // One that was looked into stays closed: what it found cannot change any more.
  const fresh = [...found].filter(([name, { kind }]) => {
    const before = known.get(name);
    return before === undefined || (before.state === "closed" && !isReviewed(kind));
  });
  // A cut-off change is no trouble any more once the person who made it has sent it again.
  const gone = pending.filter(({ kind, handle, finding }) =>
    isReviewed(kind) ? handle !== null && saved.has(handle) : !found.has(finding),
  );

  const at = now.toISOString();
  const opened = fresh.slice(0, MOST).map(([name, one]) => open(tx, one, known.get(name), at));
  // Together with the revision, no more than one transaction may update.
  const closing = gone.slice(0, Math.max(0, MOST - opened.length));
  for (const one of closing) {
    tx.update(one.record, toCase({ ...one, state: "closed", closedAt: at }, one.record));
  }
  const isPartial = fresh.length > opened.length || gone.length > closing.length;
  const kept = new Set(fresh.slice(MOST).map(([name]) => name));
  const answer: Swept = {
    opened: opened.map(({ reference }) => reference),
    closed: closing.length,
    settled: cutOff
      .filter((one) => !kept.has(findingName(unsaved(one))))
      .map(({ handle }) => handle),
    isPartial,
  };
  if (opened.length === 0 && closing.length === 0) return { refuse: answer };
  return {
    answer: { ...answer, settled: [...answer.settled], opened: [...answer.opened] },
    audit: {
      action: AUDIT_ACTIONS.RECOVERY_SWEEP,
      effect: "E",
      about: [...opened.map(({ record }) => record), ...closing.map(({ id }) => `Basic/${id}`)],
      details: {
        opened: fresh.slice(0, MOST).map(([, { kind }]) => kind),
        closed: closing.map(({ kind }) => kind),
      },
    },
  };
}

/**
 * Sweeps once. Throws when that could not be done or its outcome is unknown: the next sweep then
 * looks at the same things again, and finds the cases this one may have opened.
 */
export async function reconcile(now: Date = new Date()): Promise<Swept> {
  const ledger = operationLedger();
  const marks = checkpoints();
  const [handles, last] = await Promise.all([ledger.list(), marks.read(CHECKPOINT)]);
  const cutOff = handles
    .filter((one) => one.unresolved || now.getTime() - one.issuedAt >= ABANDONED_MS)
    .slice(0, MOST);
  // A sweep that was cut off itself is simply done again.
  const own = cutOff.filter(({ family }) => family === FAMILY);
  const theirs = cutOff.filter(({ family }) => family !== FAMILY);
  const farthest = now.getTime() - FARTHEST_MS;
  const since = new Date(Math.max(farthest, (last ?? 0) - MARGIN_MS));

  const swept = await runCommand<Swept>(
    {
      identity: "reconciliation-job",
      family: FAMILY,
      actor: { kind: "service", name: FAMILY },
      key: randomUUID(),
      intent: {
        signing: { label: "reconciliation-command" },
        fields: () => ({ command: { kind: "sweep", at: now.toISOString() } }),
      },
      reply: sweptSchema,
      allow: (member) => member === null,
      refusals: { forbidden: NOTHING, conflict: NOTHING },
      decide: async (state) => decide(state, theirs, since),
    },
    { now: () => now },
  );
  await Promise.all(
    [...swept.settled, ...own.map(({ handle }) => handle)].map(async (handle) =>
      ledger.settle(handle),
    ),
  );
  if (!swept.isPartial) await marks.write(CHECKPOINT, now.getTime());
  return swept;
}

const NOTHING: Swept = { opened: [], closed: 0, settled: [], isPartial: true };
