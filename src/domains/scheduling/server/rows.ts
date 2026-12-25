import "server-only";

import { z } from "zod";

import {
  providerExceptionSchema,
  providerHoursSchema,
  schedulingFailureSchema,
  schedulingRequestSchema,
  schedulingVersionSchema,
} from "@/domains/scheduling/contract/commands";
import {
  appointmentReadOutcomeSchema,
  appointmentSchema,
  appointmentTypeSchema,
  providerCatalogOutcomeSchema,
  providerScheduleSchema,
  readableAppointmentSchema,
  schedulingChangeSchema,
  schedulingHistorySchema,
  schedulingSummarySchema,
  typeCatalogOutcomeSchema,
} from "@/domains/scheduling/contract/read-contracts";
import type { AppointmentReadOutcome } from "@/domains/scheduling/contract/read-contracts";
import { fromRow } from "@/platform/database/from-row";

const summaryRow = fromRow(schedulingSummarySchema);
/* Rows recorded before a column existed leave it out; each `??` is what they mean. */
const typeRow = fromRow(appointmentTypeSchema, (row) => ({
  sortOrder: row.sort_order ?? null,
  icon: row.icon ?? null,
}));
/* A settings command records each weekly window's id and each time off's reason; the provider
   record keeps the fields the configuration read has always returned. */
const providerRow = providerScheduleSchema.extend({
  provider: summaryRow,
  hours: z.array(providerHoursSchema.strip()),
  exceptions: z.array(providerExceptionSchema.strip()),
});
const workflowManaged = { requestWorkflowManaged: z.boolean().default(false) };
const appointmentRow = fromRow(appointmentSchema.extend(workflowManaged));

// The appointment read also carries the patient's phone for the appointment card.
const readAppointmentRow = fromRow(
  readableAppointmentSchema.extend({
    ...workflowManaged,
    patientPhone: z.string().nullable().default(null),
  }),
);

const changeOf = <Entity extends string, Snapshot extends z.ZodType>(
  entity: Entity,
  snapshot: Snapshot,
) =>
  schedulingChangeSchema.extend({
    entity: z.literal(entity),
    before: snapshot.nullable(),
    after: snapshot,
  });
/* A change that touched no request leaves these out of its contract. */
const requestColumns = z.looseObject({
  request_id: z.uuid().nullable().default(null),
  request_before: schedulingRequestSchema
    .omit({ id: true, version: true })
    .nullable()
    .default(null),
  request_after_version: schedulingVersionSchema.nullable().default(null),
  request_transition_id: z.uuid().nullable().default(null),
});
/* `entity` tells the four snapshots apart here; the contract does not carry it. */
const changeRow = fromRow(
  z.discriminatedUnion("entity", [
    changeOf("provider", providerRow),
    changeOf("location", summaryRow),
    changeOf("appointment_type", typeRow),
    changeOf("appointment", appointmentRow),
  ]),
  (row) => ({
    before: row.before_record,
    after: row.after_record,
    actor: { id: row.actor_id, email: row.actor_email },
    requestChange:
      row.request_before === null || row.request_after_version === null
        ? null
        : {
            requestId: row.request_id,
            before: row.request_before,
            afterVersion: row.request_after_version,
            transitionId: row.request_transition_id,
          },
  }),
  requestColumns,
).transform(({ entity: _entity, ...change }) => change);

export const providerCatalogDatabaseSchema = z.union([
  providerCatalogOutcomeSchema.options[0].extend({ items: z.array(summaryRow) }),
  schedulingFailureSchema,
]);
export const typeCatalogDatabaseSchema = z.union([
  typeCatalogOutcomeSchema.options[0].extend({ items: z.array(typeRow) }),
  schedulingFailureSchema,
]);
/* A change's snapshots are typed by entity here; the contract has one type for all four. */
export const appointmentReadDatabaseSchema: z.ZodType<AppointmentReadOutcome> = z.union([
  appointmentReadOutcomeSchema.options[0].extend({
    appointment: readAppointmentRow,
    request: schedulingRequestSchema.nullable().default(null),
    history: schedulingHistorySchema.extend({ items: z.array(changeRow) }),
  }),
  schedulingFailureSchema,
]);
