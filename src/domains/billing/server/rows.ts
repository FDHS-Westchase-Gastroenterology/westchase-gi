import "server-only";

import { z } from "zod";

import {
  billingEntriesSchema,
  billingEntrySchema,
  billingFailureSchema,
  billingReadOutcomeSchema,
} from "@/domains/billing/contract";
import { fromRow } from "@/platform/database/from-row";

const entryRow = fromRow(billingEntrySchema, (row) => ({
  method: row.payment_method,
  actor: { id: row.actor_id, email: row.actor_email },
}));

export const billingReadDatabaseSchema = z.union([
  billingReadOutcomeSchema.options[0].extend({
    entries: billingEntriesSchema.extend({ items: z.array(entryRow) }),
  }),
  billingFailureSchema,
]);
