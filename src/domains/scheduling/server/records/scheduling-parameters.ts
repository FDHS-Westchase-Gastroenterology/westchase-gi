import type { OfficeDay } from "@/domains/scheduling/server/model";
import { refTo } from "@/platform/medplum/fhir";
import type { CodeableConcept, Extension } from "@/platform/medplum/fhir";
import { MEDPLUM, SYSTEM, UCUM } from "@/platform/medplum/names";

/* Medplum's own scheduling vocabulary, which `$find` reads from services and schedules. */

/** Monday is 1 in the practice's own data, as in JavaScript. */
export const WEEKDAY_CODES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

const two = (value: number) => String(value).padStart(2, "0");
/** A FHIR time cannot say 24:00; an end no later than its start means the next midnight. */
export const toTime = (minute: number) =>
  `${two(Math.floor(minute / 60) % 24)}:${two(minute % 60)}:00`;
export const fromTime = (time: string | undefined): number | null => {
  const parts = /^(\d\d):(\d\d):\d\d/u.exec(time ?? "");
  return parts === null ? null : Number(parts[1]) * 60 + Number(parts[2]);
};

export const timezone: Extension = {
  url: MEDPLUM.timezone,
  valueCode: "America/New_York",
};

export const minutes = (url: string, value: number): Extension => ({
  url,
  valueDuration: { value, unit: "min", system: UCUM, code: "min" },
});

/** The weekly windows a schedule offers a service in. */
export const weekly = (days: readonly OfficeDay[]): Extension => ({
  url: "availability",
  extension: days.map(({ weekday, openMinute, closeMinute }) => ({
    url: "availableTime",
    extension: [
      { url: "daysOfWeek", valueCode: WEEKDAY_CODES[weekday] },
      { url: "availableStartTime", valueTime: toTime(openMinute) },
      { url: "availableEndTime", valueTime: toTime(closeMinute) },
    ],
  })),
});

/** For a schedule that limits a service only by what is already on it. */
export const always: Extension = {
  url: "availability",
  extension: [
    {
      url: "availableTime",
      extension: [
        ...WEEKDAY_CODES.map((day) => ({ url: "daysOfWeek", valueCode: day })),
        { url: "allDay", valueBoolean: true },
      ],
    },
  ],
};

export const schedulingParameters = (members: readonly Extension[]): Extension => ({
  url: MEDPLUM.schedulingParameters,
  extension: [...members],
});

/** One visit type at one office, which is what Medplum calls a service. */
export interface Service {
  readonly typeId: string;
  readonly officeId: string;
  /** Its `HealthcareService`: an id, or the reference it has inside the transaction adding it. */
  readonly serviceId: string;
}

export const serviceCode = ({ typeId, officeId }: Pick<Service, "officeId" | "typeId">) =>
  `${typeId}.${officeId}`;

/** The code every service at an office shares, for time that is about the office alone. */
export const atOffice = (officeId: string): CodeableConcept => ({
  coding: [{ system: SYSTEM.service, code: officeId }],
});

export const forService = (service: Service): Extension => ({
  url: "service",
  valueReference: refTo("HealthcareService", service.serviceId),
});

/** For a schedule that takes any service. */
export const anyService: CodeableConcept = {
  coding: [{ system: MEDPLUM.serviceType, code: "all" }],
};

/** A service as a schedule or a visit names it. */
export const serviceType = (service: Service): CodeableConcept => ({
  coding: [{ system: SYSTEM.service, code: serviceCode(service) }],
  extension: [
    {
      url: MEDPLUM.serviceTypeReference,
      valueReference: refTo("HealthcareService", service.serviceId),
    },
  ],
});

export const serviceTypes = (services: readonly Service[]) =>
  services.length === 0 ? {} : { serviceType: services.map((service) => serviceType(service)) };

export const forServices = (services: readonly Service[], extra: readonly Extension[]) =>
  services.length === 0
    ? []
    : [schedulingParameters([...services.map((service) => forService(service)), ...extra])];

/** The type and office a service's code names, or null for the code an office's services share. */
export function serviceIn(
  concept: CodeableConcept,
): { readonly typeId: string; readonly officeId: string } | null {
  const code = concept.coding?.find((coding) => coding.system === SYSTEM.service)?.code ?? "";
  const [typeId = "", officeId = ""] = code.split(".");
  return typeId === "" || officeId === "" ? null : { typeId, officeId };
}
