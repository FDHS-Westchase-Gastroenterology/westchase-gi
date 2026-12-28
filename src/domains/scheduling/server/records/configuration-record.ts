import { z } from "zod";

import { appointmentTypeIconSchema } from "@/domains/scheduling/contract/commands";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  codeOf,
  extCode,
  extensionsOf,
  extGroup,
  extInteger,
  extString,
  integerIn,
  otherExtensions,
  recordCode,
  stringIn,
} from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, PRACTICE, RECORD } from "@/platform/medplum/names";

/* What is the practice's own and no provider's, office's or type's: how far apart bookings start,
   and the order and icons of the visit types. */

const configurationSchema = z.object({
  bookingInterval: z.int().positive(),
  version: z.int().positive(),
  types: z.array(
    z.object({ id: z.string(), icon: appointmentTypeIconSchema, position: z.int().positive() }),
  ),
});
export type Configuration = Readonly<z.output<typeof configurationSchema>>;
export type StoredConfiguration = Configuration & {
  readonly id: string;
  readonly resource: Stored<Basic>;
};

export const toConfiguration = (configuration: Configuration, current?: Basic): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.configuration),
  identifier: [{ system: IDENTIFIER.schedule, value: PRACTICE }],
  extension: [
    ...otherExtensions(current, ["booking-interval", "record-version", "visit-type"]),
    ...extInteger("booking-interval", configuration.bookingInterval),
    ...extInteger("record-version", configuration.version),
    ...configuration.types.map(({ id, icon, position }) =>
      extGroup("visit-type", [
        ...extString("id", id),
        ...extCode("icon", icon),
        ...extInteger("position", position),
      ]),
    ),
  ],
});

export function fromConfiguration(resource: Stored<Basic>): StoredConfiguration {
  const parsed = configurationSchema.safeParse({
    bookingInterval: integerIn(resource, "booking-interval"),
    version: integerIn(resource, "record-version"),
    types: extensionsOf(resource, "visit-type").map((group) => ({
      id: stringIn(group, "id"),
      icon: codeOf(group, "icon"),
      position: integerIn(group, "position"),
    })),
  });
  if (!parsed.success) throw new MedplumFailure("integrity");
  return { ...parsed.data, id: resource.id, resource };
}
