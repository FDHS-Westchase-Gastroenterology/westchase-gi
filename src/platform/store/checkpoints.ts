import "server-only";

import { table } from "./stores";
import { secondsAt } from "./table";
import type { ItemTable } from "./table";

/* How far a job had looked when it last finished. Losing one costs time and nothing else: the job
   then looks at more than it needs to. */

const RETAINED_SECONDS = 90 * 24 * 60 * 60;

const keyOf = (job: string) => ({ sessionId: `checkpoint#${job}` });

export interface Checkpoints {
  readonly read: (job: string) => Promise<number | null>;
  readonly write: (job: string, at: number) => Promise<void>;
}

export const checkpoints = (items: () => ItemTable = () => table("sessions")): Checkpoints => ({
  async read(job) {
    const item = await items().get(keyOf(job));
    return typeof item?.reached === "number" ? item.reached : null;
  },
  async write(job, at) {
    const values = { reached: at, expiresAt: secondsAt(at) + RETAINED_SECONDS };
    const current = await items().get(keyOf(job));
    const version = Number(current?.version ?? 0);
    // Of two that finish at once either may stay.
    if (current === null) await items().create(keyOf(job), { ...values, version: 1 });
    else await items().replace(keyOf(job), { ...values, version: version + 1 }, version);
  },
});
