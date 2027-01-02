import { z } from "zod";

import { appointmentTypeIconSchema } from "@/domains/scheduling/contract/commands";
import { recordCode } from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, PRACTICE, RECORD } from "@/platform/medplum/names";
import {
  code,
  fields,
  groups,
  integer,
  text,
  version,
  whole,
} from "@/platform/medplum/record-fields";
import type { RecordOf } from "@/platform/medplum/record-fields";

/* What is the practice's own and no provider's, office's or type's: how far apart bookings start,
   and the order and icons of the visit types. */

const configurationFields = fields({
  bookingInterval: integer("booking-interval", z.int().positive()),
  version: version("record-version"),
  types: groups(
    "visit-type",
    fields({
      id: text("id", z.string()),
      icon: code("icon", appointmentTypeIconSchema),
      /** Its place in the booking order. */
      position: integer("position", z.int().positive()),
    }),
  ),
});
export type Configuration = RecordOf<typeof configurationFields>;
export type StoredConfiguration = Configuration & {
  readonly id: string;
  readonly resource: Stored<Basic>;
};

export const toConfiguration = (configuration: Configuration, current?: Basic): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.configuration),
  identifier: [{ system: IDENTIFIER.schedule, value: PRACTICE }],
  extension: configurationFields.write(configuration, current),
});

export const fromConfiguration = (resource: Stored<Basic>): StoredConfiguration => ({
  ...whole(configurationFields.schema, configurationFields.read(resource)),
  id: resource.id,
  resource,
});
