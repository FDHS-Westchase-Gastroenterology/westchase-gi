import { z } from "zod";

import type { OfficeRecord } from "@/domains/scheduling/server/model";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  codeable,
  codeOf,
  extCode,
  extInteger,
  extString,
  integerIn,
  otherExtensions,
  refTo,
  stringIn,
} from "@/platform/medplum/fhir";
import type { Location, Schedule, Stored } from "@/platform/medplum/fhir";
import { MEDPLUM, SYSTEM } from "@/platform/medplum/names";
import { DAY_MINUTES } from "@/platform/time/practice-clock";

import {
  always,
  forService,
  fromTime,
  minutes,
  schedulingParameters,
  serviceType,
  timezone,
  toTime,
  WEEKDAY_CODES,
} from "./scheduling-parameters";
import type { Service } from "./scheduling-parameters";

/* An office is a `Location` with one `Schedule` of its own. That schedule is always open: a
   provider's hours are already inside the office's, and what closes the office is a `Slot` on it.
   It takes far more visits at a time than there are providers, and holds no preparation, so
   nobody's preparation can keep the building busy. */

export interface Office extends OfficeRecord {
  readonly id: string;
  readonly resource: Stored<Location>;
  readonly schedule: Stored<Schedule>;
}

/** More visits at once than the practice will ever have providers. */
export const OFFICE_CAPACITY = 100;

const officeSchema = z.object({
  name: z.string().min(1),
  requestLocation: z.enum(["tampa", "lutz"]).nullable(),
  version: z.int().positive(),
  detailsVersion: z.int().positive(),
  hours: z.array(
    z.object({ weekday: z.int().min(0).max(6), openMinute: z.int(), closeMinute: z.int() }),
  ),
});

const OWN = ["maps-query", "request-location", "record-version", "details-version"] as const;

export function toLocation(office: OfficeRecord, current?: Location): Location {
  const { street, city, region, postal, hours } = office;
  const { address: _address, hoursOfOperation: _hours, ...kept } = current ?? {};
  const address = {
    ...(street === null ? {} : { line: [street] }),
    ...(city === null ? {} : { city }),
    ...(region === null ? {} : { state: region }),
    ...(postal === null ? {} : { postalCode: postal }),
  };
  return {
    ...kept,
    resourceType: "Location",
    status: office.active ? "active" : "inactive",
    mode: "instance",
    name: office.name,
    ...(Object.keys(address).length === 0 ? {} : { address }),
    ...(hours.length === 0
      ? {}
      : {
          hoursOfOperation: hours
            .toSorted((a, b) => a.weekday - b.weekday)
            .map(({ weekday, openMinute, closeMinute }) => ({
              daysOfWeek: [WEEKDAY_CODES[weekday]],
              openingTime: toTime(openMinute),
              closingTime: toTime(closeMinute),
            })),
        }),
    extension: [
      ...otherExtensions(current, OWN).filter(({ url }) => url !== MEDPLUM.timezone),
      timezone,
      ...extString("maps-query", office.mapsQuery),
      ...extCode("request-location", office.requestLocation),
      ...extInteger("record-version", office.version),
      ...extInteger("details-version", office.detailsVersion),
    ],
  };
}

export const toOfficeSchedule = (
  officeId: string,
  services: readonly Service[],
  current?: Schedule,
): Schedule => {
  const { serviceType: _services, ...kept } = current ?? {};
  return {
    ...kept,
    resourceType: "Schedule",
    active: true,
    serviceCategory: [codeable(SYSTEM.scheduleUse, "office")],
    ...(services.length === 0
      ? {}
      : { serviceType: services.map((service) => serviceType(service)) }),
    actor: [refTo("Location", officeId)],
    extension: [
      ...(current?.extension?.filter(({ url }) => url !== MEDPLUM.schedulingParameters) ?? []),
      ...(services.length === 0
        ? []
        : [
            schedulingParameters([
              ...services.map((service) => forService(service)),
              always,
              minutes("bufferBefore", 0),
              minutes("bufferAfter", 0),
              { url: "slotCapacity", valuePositiveInt: OFFICE_CAPACITY },
            ]),
          ]),
    ],
  };
};

export function fromLocation(resource: Stored<Location>, schedule: Stored<Schedule>): Office {
  const parsed = officeSchema.safeParse({
    name: resource.name,
    requestLocation: codeOf(resource, "request-location"),
    version: integerIn(resource, "record-version"),
    detailsVersion: integerIn(resource, "details-version"),
    hours: (resource.hoursOfOperation ?? []).map((day) => {
      const openMinute = fromTime(day.openingTime);
      const closeMinute = fromTime(day.closingTime);
      return {
        weekday: WEEKDAY_CODES.findIndex((code) => code === day.daysOfWeek?.at(0)),
        openMinute,
        closeMinute: closeMinute === 0 ? DAY_MINUTES : closeMinute,
      };
    }),
  });
  if (!parsed.success) throw new MedplumFailure("integrity");
  const { address } = resource;
  return {
    ...parsed.data,
    id: resource.id,
    active: resource.status === "active",
    street: address?.line?.at(0) ?? null,
    city: address?.city ?? null,
    region: address?.state ?? null,
    postal: address?.postalCode ?? null,
    mapsQuery: stringIn(resource, "maps-query"),
    resource,
    schedule,
  };
}
