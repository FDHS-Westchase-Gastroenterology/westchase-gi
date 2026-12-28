import type {
  Basic,
  CodeableConcept,
  Extension,
  Identifier,
  Reference,
  Resource,
} from "@medplum/fhirtypes";

import { extensionUrl, SYSTEM } from "./names";
import type { RecordCode } from "./names";

/* The FHIR types the domains map, re-exported so that only this folder imports the vendor
   packages, and the small reads and writes of elements every mapping shares. */

export type {
  AccessPolicy,
  Account,
  Appointment,
  AppointmentParticipant,
  AuditEvent,
  AuditEventEntity,
  Basic,
  Bundle,
  BundleEntry,
  ChargeItem,
  CodeableConcept,
  Communication,
  ContactPoint,
  Device,
  DocumentReference,
  Extension,
  HealthcareService,
  HumanName,
  Identifier,
  Location,
  Organization,
  OrganizationContact,
  Patient,
  Person,
  Practitioner,
  PractitionerRole,
  ProjectMembership,
  Provenance,
  QuestionnaireResponse,
  QuestionnaireResponseItem,
  Reference,
  Resource,
  Schedule,
  Slot,
  Task,
} from "@medplum/fhirtypes";

export type ResourceType = Resource["resourceType"];
export type ResourceOf<Type extends ResourceType> = Extract<Resource, { resourceType: Type }>;

/** A resource a server stored: it has an identity and a version. */
export type Stored<T extends Resource> = T & {
  readonly id: string;
  readonly meta: { readonly versionId: string; readonly lastUpdated: string };
};

export interface Extended {
  readonly extension?: readonly Extension[];
}

export function hasResourceType<Type extends ResourceType>(
  value: unknown,
  resourceType: Type,
): value is ResourceOf<Type> {
  return (
    typeof value === "object" &&
    value !== null &&
    "resourceType" in value &&
    value.resourceType === resourceType
  );
}

export function isStored<T extends Resource>(resource: T): resource is Stored<T> {
  return (
    typeof resource.id === "string" &&
    typeof resource.meta?.versionId === "string" &&
    typeof resource.meta.lastUpdated === "string"
  );
}

/** An instant of an element, in the one form the portal compares and stores. */
export const isoOf = (instant: string | undefined): string | null => {
  if (instant === undefined) return null;
  const parsed = Date.parse(instant);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
};

/* Codes. */

export const codeable = (system: string, code: string, text?: string): CodeableConcept => ({
  coding: [{ system, code }],
  ...(text === undefined ? {} : { text }),
});

export function codeIn(concept: CodeableConcept | undefined, system: string): string | null {
  return concept?.coding?.find((coding) => coding.system === system)?.code ?? null;
}

export function codeAmong(
  concepts: readonly CodeableConcept[] | undefined,
  system: string,
): string | null {
  for (const concept of concepts ?? []) {
    const code = codeIn(concept, system);
    if (code !== null) return code;
  }
  return null;
}

export const recordCode = (code: RecordCode): CodeableConcept => codeable(SYSTEM.record, code);

export const isRecord = (basic: Basic, code: RecordCode) =>
  codeIn(basic.code, SYSTEM.record) === code;

/* Identifiers. */

export function identifierIn(
  identifiers: readonly Identifier[] | undefined,
  system: string,
): string | null {
  return identifiers?.find((identifier) => identifier.system === system)?.value ?? null;
}

/* References. */

export const refTo = <Type extends ResourceType>(
  resourceType: Type,
  id: string,
): Reference<ResourceOf<Type>> => ({
  reference: id.startsWith("urn:uuid:") ? id : `${resourceType}/${id}`,
});

/** The id a reference names, when it names that type of resource. */
export function idFrom(
  reference: Reference | undefined,
  resourceType: ResourceType,
): string | null {
  const parts = reference?.reference?.split("/") ?? [];
  return parts.length === 2 && parts[0] === resourceType && parts[1] !== "" ? parts[1] : null;
}

/* Extensions of this practice, each named by its last path segment. */

export function extensionOf(element: Extended | undefined, name: string): Extension | undefined {
  const url = extensionUrl(name);
  return element?.extension?.find((extension) => extension.url === url);
}

export function extensionsOf(element: Extended | undefined, name: string): readonly Extension[] {
  const url = extensionUrl(name);
  return element?.extension?.filter((extension) => extension.url === url) ?? [];
}

export const stringIn = (element: Extended | undefined, name: string): string | null =>
  extensionOf(element, name)?.valueString ?? null;

export const codeOf = (element: Extended | undefined, name: string): string | null =>
  extensionOf(element, name)?.valueCode ?? null;

export const instantIn = (element: Extended | undefined, name: string): string | null =>
  isoOf(extensionOf(element, name)?.valueInstant);

export const dateIn = (element: Extended | undefined, name: string): string | null =>
  extensionOf(element, name)?.valueDate ?? null;

export const integerIn = (element: Extended | undefined, name: string): number | null =>
  extensionOf(element, name)?.valueInteger ?? null;

export const decimalIn = (element: Extended | undefined, name: string): number | null =>
  extensionOf(element, name)?.valueDecimal ?? null;

export const booleanIn = (element: Extended | undefined, name: string): boolean | null =>
  extensionOf(element, name)?.valueBoolean ?? null;

export const referenceIn = (
  element: Extended | undefined,
  name: string,
  resourceType: ResourceType,
): string | null => idFrom(extensionOf(element, name)?.valueReference, resourceType);

type ExtensionValue = Omit<Extension, "id" | "url" | "extension">;

/** One extension of this practice, or none when it holds no value. */
const valued = (name: string, value: ExtensionValue | null): readonly Extension[] =>
  value === null ? [] : [{ url: extensionUrl(name), ...value }];

export const extString = (name: string, value: string | null) =>
  valued(name, value === null || value === "" ? null : { valueString: value });
export const extCode = (name: string, value: string | null) =>
  valued(name, value === null ? null : { valueCode: value });
export const extInstant = (name: string, value: string | null) =>
  valued(name, value === null ? null : { valueInstant: value });
export const extDate = (name: string, value: string | null) =>
  valued(name, value === null ? null : { valueDate: value });
export const extInteger = (name: string, value: number | null) =>
  valued(name, value === null ? null : { valueInteger: value });
/** For whole numbers beyond FHIR's 32-bit `integer`, such as an amount in cents. */
export const extDecimal = (name: string, value: number | null) =>
  valued(name, value === null ? null : { valueDecimal: value });
export const extBoolean = (name: string, value: boolean | null) =>
  valued(name, value === null ? null : { valueBoolean: value });
export const extReference = (name: string, resourceType: ResourceType, id: string | null) =>
  valued(name, id === null ? null : { valueReference: refTo(resourceType, id) });

export const extGroup = (name: string, members: readonly Extension[]): Extension => ({
  url: extensionUrl(name),
  extension: [...members],
});

/** An `extension` member, or nothing: FHIR refuses an empty array. */
export const withExtensions = (extensions: readonly Extension[]): { extension?: Extension[] } =>
  extensions.length === 0 ? {} : { extension: [...extensions] };

/** The extensions of an element that are not among the named ones, kept through a rewrite. */
export function otherExtensions(
  element: Extended | undefined,
  names: readonly string[],
): readonly Extension[] {
  const urls = new Set<string>(names.map((name) => extensionUrl(name)));
  return element?.extension?.filter((extension) => !urls.has(extension.url)) ?? [];
}
