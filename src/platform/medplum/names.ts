/* Every canonical URL, identifier system and code this practice adds to FHIR, in one place. They
   are identifiers: nothing is served at these addresses. `medplum/` holds the matching profiles
   and terminology, and test/unit/medplum/definitions.test.ts keeps the two in step. */

/** The stable WGI canonical namespace. */
export const FHIR_BASE = "https://westchasegi.com/fhir";

/** One namespaced coding system, identifier system or extension of this practice. */
export const wgi = <Path extends string>(path: Path) => `${FHIR_BASE}/${path}` as const;

/** An extension this practice defines. */
export const extensionUrl = <Name extends string>(name: Name) =>
  `${FHIR_BASE}/StructureDefinition/${name}` as const;

export const SYSTEM = {
  /** What a `Basic` holds. */
  record: wgi("record"),
  task: wgi("task"),
  requestState: wgi("request-state"),
  closure: wgi("closure"),
  service: wgi("service"),
  staffRole: wgi("staff-role"),
  /** What a `Slot` holds: a visit, its preparation, an exception to the weekly hours. */
  slotUse: wgi("slot-use"),
  /** What a `Schedule` is for. */
  scheduleUse: wgi("schedule-use"),
  audit: wgi("audit"),
  action: wgi("action"),
  executor: wgi("executor"),
  cancellation: wgi("cancellation"),
  delivery: wgi("delivery"),
  clinicalKind: wgi("clinical-kind"),
  ledgerKind: wgi("ledger-kind"),
} as const;

export const IDENTIFIER = {
  practice: wgi("id/practice"),
  receipt: wgi("id/receipt"),
  change: wgi("id/change"),
  /** The primary key a record had before the move to Medplum. */
  legacy: wgi("id/legacy"),
  request: wgi("id/request"),
  provider: wgi("id/provider"),
  location: wgi("id/location"),
  visitType: wgi("id/visit-type"),
  staff: wgi("id/staff"),
  member: wgi("id/member"),
  recipient: wgi("id/recipient"),
  delivery: wgi("id/delivery"),
  account: wgi("id/account"),
  schedule: wgi("id/schedule"),
  preference: wgi("id/preference"),
  release: wgi("id/release-engagement"),
  /** What a recovery case is about, so that the same trouble is one case. */
  finding: wgi("id/finding"),
} as const;

/** The code of each `Basic` this practice stores. */
export const RECORD = {
  revision: "practice-revision",
  receipt: "command-receipt",
  configuration: "practice-configuration",
  member: "member-state",
  preference: "member-preference",
  release: "release-engagement",
  ledgerEntry: "ledger-entry",
  signer: "clinical-signer",
  staffIntent: "staff-intent",
  externalIntent: "external-intent",
  hold: "legal-hold",
  disposition: "request-disposition",
  recoveryCase: "recovery-case",
} as const;

export type RecordCode = (typeof RECORD)[keyof typeof RECORD];

/** The one practice this deployment serves; its revision record carries this identifier. */
export const PRACTICE = "westchase-gi";

/** Medplum's own scheduling extensions, read by `$find`. */
export const MEDPLUM = {
  schedulingParameters: "https://medplum.com/fhir/StructureDefinition/SchedulingParameters",
  serviceType: "https://medplum.com/fhir/CodeSystem/scheduling-service-type",
  serviceTypeReference: "https://medplum.com/fhir/service-type-reference",
  slotCapacity: "https://medplum.com/fhir/StructureDefinition/SchedulingSlotCapacity",
  timezone: "http://hl7.org/fhir/StructureDefinition/timezone",
} as const;

export const UCUM = "http://unitsofmeasure.org";
