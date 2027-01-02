import "server-only";

import { table } from "./stores";
import { isLive, secondsAt } from "./table";
import type { Item, ItemTable } from "./table";

/* Commands whose outcome is not known yet. A handle is written before a command is sent and
   removed once its outcome is proven, so a server that stops in between leaves a trace that the
   reconciliation job and the person who sent it can both follow. A handle says who sent which
   family of command and when: no patient, no record, and no key that could send it again. */

const PREFIX = "operation#";
/** An unresolved command is looked at within a day; the evidence itself lives in Medplum. */
const RETAINED_SECONDS = 7 * 24 * 60 * 60;

export interface Operation {
  /** The receipt this command would leave, already a digest of its key. */
  readonly handle: string;
  readonly family: string;
  /** The staff member who sent it, or `public` for the appointment form. */
  readonly member: string;
  readonly issuedAt: number;
  /** False while its first attempt may still be running. */
  readonly unresolved: boolean;
}

export interface OperationLedger {
  readonly begin: (operation: Omit<Operation, "issuedAt" | "unresolved">) => Promise<void>;
  /** The outcome is proven, whatever it was. */
  readonly settle: (handle: string) => Promise<void>;
  /** The command gave up without an answer. */
  readonly leaveUnresolved: (handle: string) => Promise<void>;
  readonly read: (handle: string) => Promise<Operation | null>;
  readonly list: () => Promise<readonly Operation[]>;
}

const keyOf = (handle: string) => ({ sessionId: `${PREFIX}${handle}` });

const toOperation = (item: Item): Operation => ({
  handle: String(item.sessionId).slice(PREFIX.length),
  family: String(item.family),
  member: String(item.member),
  issuedAt: Number(item.issuedAt),
  unresolved: item.state === "unresolved",
});

export function operationLedger(
  items: () => ItemTable = () => table("sessions"),
  now: () => number = Date.now,
): OperationLedger {
  return {
    async begin({ handle, family, member }) {
      const sent = {
        family,
        member,
        issuedAt: now(),
        state: "sent",
        expiresAt: secondsAt(now()) + RETAINED_SECONDS,
      };
      if (await items().create(keyOf(handle), { ...sent, version: 1 })) return;
      // The same command, sent again: it is on its way once more, from now on.
      const version = Number((await items().get(keyOf(handle)))?.version);
      if (Number.isInteger(version)) {
        await items().replace(keyOf(handle), { ...sent, version: version + 1 }, version);
      }
    },
    async settle(handle) {
      await items().remove(keyOf(handle));
    },
    async leaveUnresolved(handle) {
      const item = await items().get(keyOf(handle));
      if (item === null) return;
      const version = Number(item.version);
      await items().replace(
        keyOf(handle),
        { ...item, state: "unresolved", version: version + 1 },
        version,
      );
    },
    async read(handle) {
      const item = await items().get(keyOf(handle));
      return isLive(item, secondsAt(now())) ? toOperation(item) : null;
    },
    async list() {
      const found = await items().list(PREFIX);
      return found.filter((item) => isLive(item, secondsAt(now()))).map(toOperation);
    },
  };
}

const CHECKPOINT_RETAINED_SECONDS = 90 * 24 * 60 * 60;
const checkpointKey = (job: string) => ({ sessionId: `checkpoint#${job}` });

/** How far a background job had looked when it last finished. */
export const checkpoints = (items: () => ItemTable = () => table("sessions")) => ({
  async read(job: string): Promise<number | null> {
    const item = await items().get(checkpointKey(job));
    return typeof item?.reached === "number" ? item.reached : null;
  },
  async write(job: string, at: number): Promise<void> {
    const key = checkpointKey(job);
    const values = { reached: at, expiresAt: secondsAt(at) + CHECKPOINT_RETAINED_SECONDS };
    const current = await items().get(key);
    const version = Number(current?.version ?? 0);
    if (current === null) await items().create(key, { ...values, version: 1 });
    else await items().replace(key, { ...values, version: version + 1 }, version);
  },
});
