import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import type { VisitTypeRecord } from "@/domains/scheduling/server/model";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  booleanIn,
  extBoolean,
  extensionsOf,
  extInstant,
  extInteger,
  identifierIn,
  instantIn,
  integerIn,
  otherExtensions,
  refTo,
} from "@/platform/medplum/fhir";
import type { Extension, HealthcareService, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, MEDPLUM, SYSTEM } from "@/platform/medplum/names";

import type { Configuration } from "./configuration-record";
import { atOffice, minutes, schedulingParameters, serviceCode } from "./scheduling-parameters";

/* A visit type is one `HealthcareService` for each office, because that is what Medplum can offer
   at one office and not at another. They share the type's id and must say the same; the type's
   place in the booking order and its icon are the practice's. */

export interface VisitType extends VisitTypeRecord {
  readonly id: string;
  /** By office. */
  readonly services: ReadonlyMap<string, Stored<HealthcareService>>;
}

const typeSchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable(),
  durationMinutes: z.int().positive(),
  bufferBeforeMinutes: z.int().nonnegative(),
  bufferAfterMinutes: z.int().nonnegative(),
  bookingInterval: z.int().positive(),
  active: z.boolean(),
  archived: z.boolean(),
  version: z.int().positive(),
  createdAt: z.iso.datetime(),
});
type ServiceFields = z.output<typeof typeSchema>;

const OWN = ["record-version", "created-at", "archived"] as const;

export type ServiceRecord = Omit<VisitTypeRecord, "icon" | "position"> & {
  readonly bookingInterval: number;
};

export const toHealthcareService = (
  type: ServiceRecord,
  { typeId, officeId }: { readonly typeId: string; readonly officeId: string },
  current?: HealthcareService,
): HealthcareService => {
  const { comment: _comment, ...kept } = current ?? {};
  return {
    ...kept,
    resourceType: "HealthcareService",
    active: type.active,
    identifier: [{ system: IDENTIFIER.visitType, value: typeId }],
    name: type.name,
    ...(type.description === null ? {} : { comment: type.description }),
    type: [
      { coding: [{ system: SYSTEM.service, code: serviceCode({ typeId, officeId }) }] },
      atOffice(officeId),
    ],
    location: [refTo("Location", officeId)],
    // Offers no time of its own, so a schedule that says nothing about it cannot be booked for it.
    availableTime: [{ allDay: false }],
    extension: [
      ...otherExtensions(current, OWN).filter(({ url }) => url !== MEDPLUM.schedulingParameters),
      ...extInteger("record-version", type.version),
      ...extInstant("created-at", type.createdAt),
      ...extBoolean("archived", type.archived ? true : null),
      schedulingParameters([
        minutes("duration", type.durationMinutes),
        minutes("bufferBefore", type.bufferBeforeMinutes),
        minutes("bufferAfter", type.bufferAfterMinutes),
        minutes("alignmentInterval", type.bookingInterval),
        { url: "alignmentTimezone", valueCode: "America/New_York" },
      ]),
    ],
  };
};

const minutesIn = (parameters: Extension | undefined, url: string) =>
  parameters?.extension?.find((member) => member.url === url)?.valueDuration?.value ?? null;

function fieldsOf(service: Stored<HealthcareService>): ServiceFields {
  const parameters = service.extension?.find(({ url }) => url === MEDPLUM.schedulingParameters);
  const parsed = typeSchema.safeParse({
    name: service.name,
    description: service.comment ?? null,
    durationMinutes: minutesIn(parameters, "duration"),
    bufferBeforeMinutes: minutesIn(parameters, "bufferBefore"),
    bufferAfterMinutes: minutesIn(parameters, "bufferAfter"),
    bookingInterval: minutesIn(parameters, "alignmentInterval"),
    active: service.active,
    archived: booleanIn(service, "archived") === true,
    version: integerIn(service, "record-version"),
    createdAt: instantIn(service, "created-at"),
  });
  if (!parsed.success || extensionsOf(service, "record-version").length !== 1) {
    throw new MedplumFailure("integrity");
  }
  return parsed.data;
}

/** The practice's visit types, from the services of every office. */
export function fromServices(
  resources: readonly Stored<HealthcareService>[],
  officeIds: readonly string[],
  { bookingInterval, types }: Pick<Configuration, "bookingInterval" | "types">,
): readonly VisitType[] {
  const groups = Map.groupBy(resources, (service) =>
    identifierIn(service.identifier, IDENTIFIER.visitType),
  );
  return [...groups].map(([id, services]) => {
    const placed = types.find((type) => type.id === id);
    const [first, ...others] = services.map((service) => fieldsOf(service));
    const byOffice = new Map(
      services.map((service) => [
        service.location?.at(0)?.reference?.replace("Location/", "") ?? "",
        service,
      ]),
    );
    const whole =
      services.length === officeIds.length && officeIds.every((officeId) => byOffice.has(officeId));
    // A type the offices disagree about could be booked at one and refused at the other.
    if (
      id === null ||
      placed === undefined ||
      !whole ||
      // A deleted type keeps the interval it was last booked under.
      (!first.archived && first.bookingInterval !== bookingInterval) ||
      !others.every((other) => isDeepStrictEqual(other, first))
    ) {
      throw new MedplumFailure("integrity");
    }
    const { bookingInterval: _interval, ...fields } = first;
    return { ...fields, id, icon: placed.icon, position: placed.position, services: byOffice };
  });
}
