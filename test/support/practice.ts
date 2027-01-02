import { randomUUID } from "node:crypto";
import { mock } from "node:test";

import type { CardBooking } from "@/domains/booking/server/book";
import type { PatientCommandInput } from "@/domains/patients/contract";
import { executePatientCommand } from "@/domains/patients/server/commands";
import type { AppointmentCommandInput } from "@/domains/scheduling/contract/commands";
import type { SettingsCommand } from "@/domains/scheduling/contract/settings-contracts";
import { readPractice } from "@/domains/scheduling/server/practice";
import type { Practice } from "@/domains/scheduling/server/practice";
import { executeSchedulingSettingsCommand } from "@/domains/scheduling/server/settings/command";
import { executeAppointmentCommand } from "@/domains/scheduling/server/visits/command";
import { readVisit } from "@/domains/scheduling/server/visits/visit-read";
import type { FhirReader } from "@/platform/medplum/search";

import { seedScheduling, workweek } from "../../medplum/seeds/practice";
import type { SeededPractice } from "../../medplum/seeds/practice";
import { startMedplum } from "./medplum";
import type { TestMedplum, TestStaff } from "./medplum";

/* A practice with both offices, a visit type and providers, set up through the same commands the
   Settings window sends. Everybody in it is fictional, and so is the day: it is always 10:00 on
   Monday 4 January 2027 when a test starts. */

const OPENING_TIME = "2027-01-04T10:00:00-05:00";

/** Moves the clock, for what depends on how long ago something was. */
export function setClock(instant: string): void {
  mock.timers.setTime(Date.parse(instant));
}

type Saved = Extract<
  Awaited<ReturnType<typeof executeSchedulingSettingsCommand>>,
  { readonly ok: true }
>;

export interface TestPractice extends SeededPractice {
  readonly medplum: TestMedplum;
  readonly admin: TestStaff;
  readonly reader: FhirReader;
  /** Sends a settings command as the administrator. */
  readonly settings: (
    command: SettingsCommand,
    idempotencyKey?: string,
  ) => ReturnType<typeof executeSchedulingSettingsCommand>;
  /** The same for one that has to work. */
  readonly change: (command: SettingsCommand) => Promise<Saved>;
  readonly read: () => Promise<Practice>;
}

export async function startPractice(): Promise<TestPractice> {
  mock.timers.reset();
  const medplum = await startMedplum();
  mock.timers.enable({ apis: ["Date"], now: Date.parse(OPENING_TIME) });
  const seeded = await seedScheduling(medplum.records.create);
  const admin = await medplum.staff("admin", "Alex Example");
  const reader = await medplum.readerAs("staff");
  const settings: TestPractice["settings"] = async (command, idempotencyKey = randomUUID()) =>
    executeSchedulingSettingsCommand(admin, { idempotencyKey, command });
  return {
    ...seeded,
    medplum,
    admin,
    reader,
    settings,
    async change(command) {
      const saved = await settings(command);
      if (!saved.ok) throw new Error(`${command.kind} was refused: ${saved.code}`);
      return saved;
    },
    read: async () => readPractice(reader),
  };
}

const VISIT_TYPE = {
  kind: "save_appointment_type",
  id: null,
  expectedVersion: null,
  name: "Office visit",
  durationMinutes: 30,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  icon: "stethoscope",
  description: null,
  providerIds: [],
} as const satisfies SettingsCommand;

type SettingsOf<Kind extends SettingsCommand["kind"]> = Extract<SettingsCommand, { kind: Kind }>;

/** Adds a visit type and returns its id. */
export async function addType(
  { change }: Pick<TestPractice, "change">,
  over: Partial<SettingsOf<"save_appointment_type">> = {},
): Promise<string> {
  const { id } = await change({ ...VISIT_TYPE, ...over });
  return id;
}

/** Adds a provider who works Monday to Friday from 9 to noon at one office. */
export async function addProvider(
  { change }: Pick<TestPractice, "change">,
  locationId: string,
  over: Partial<SettingsOf<"add_provider">> = {},
): Promise<string> {
  const { id } = await change({
    kind: "add_provider",
    name: "Morgan Sample",
    credentials: "MD",
    hours: workweek(540, 720).map((day) => ({ ...day, locationId })),
    ...over,
  });
  return id;
}

/** All a booking needs besides who and when: a visit type, and a provider in Tampa who offers it. */
export async function addPlace(practice: Pick<TestPractice, "change" | "tampaId">) {
  return {
    locationId: practice.tampaId,
    appointmentTypeId: await addType(practice),
    providerId: await addProvider(practice, practice.tampaId),
  };
}

/** What a request's record card sends to book its visit, for nine o'clock on Wednesday. */
export async function cardBooking(
  { read }: Pick<TestPractice, "read">,
  { locationId, appointmentTypeId, providerId }: Awaited<ReturnType<typeof addPlace>>,
  requestId: string,
): Promise<CardBooking> {
  const { types } = await read();
  const type = types.find(({ id }) => id === appointmentTypeId);
  if (type === undefined) throw new Error(`Unknown appointment type: ${appointmentTypeId}`);
  return {
    idempotencyKey: randomUUID(),
    command: {
      locationId,
      appointmentTypeId,
      providerId,
      patientId: null,
      expectedTypeVersion: String(type.version),
      start: { date: "2027-01-06", time: "09:00" },
      sourceRequestId: requestId,
      requestVersion: "1",
    },
  };
}

/** Updates an office's hours (Tampa by default) with fictional address defaults. */
export async function setOfficeHours(
  { change, read, tampaId }: Pick<TestPractice, "change" | "read" | "tampaId">,
  hours: SettingsOf<"save_location_details">["hours"],
  over: Partial<SettingsOf<"save_location_details">> = {},
) {
  const id = over.id ?? tampaId;
  const office = (await read()).offices.find((one) => one.id === id);
  return change({
    kind: "save_location_details",
    id,
    expectedVersion: String(office?.detailsVersion),
    name: office?.name ?? "Tampa",
    street: "1 Example Way",
    city: "Tampa",
    region: "FL",
    postal: "33600",
    mapsQuery: "1 Example Way, Tampa, FL",
    hours,
    keepBooked: false,
    dryRun: false,
    ...over,
  });
}

/** Updates a provider's weekly hours from `startsOn` at their current hours version. */
export async function setProviderHours(
  { change, read }: Pick<TestPractice, "change" | "read">,
  id: string,
  over: Partial<SettingsOf<"set_provider_weekly_hours">> &
    Pick<SettingsOf<"set_provider_weekly_hours">, "hours" | "startsOn">,
) {
  const provider = (await read()).providers.find((one) => one.id === id);
  return change({
    kind: "set_provider_weekly_hours",
    id,
    expectedVersion: String(provider?.hoursVersion),
    keepBooked: false,
    dryRun: false,
    ...over,
  });
}

/** Adds time off for a provider, defaulting to an all-day personal block on `startsOn`. */
export async function addTimeOff(
  { change }: Pick<TestPractice, "change">,
  id: string,
  over: Partial<SettingsOf<"add_time_off">> & { readonly startsOn: string },
) {
  return change({
    kind: "add_time_off",
    id,
    endsOn: over.startsOn,
    allDay: true,
    startMinute: null,
    endMinute: null,
    reason: "personal",
    dryRun: false,
    ...over,
  });
}

/** Lets visits start every so many minutes. */
export const bookEvery = async (
  { change, configurationId: id }: Pick<TestPractice, "change" | "configurationId">,
  minutes: number,
  expectedVersion = "1",
) => change({ kind: "set_booking_interval", id, expectedVersion, minutes });

/** Sends one patient command as the administrator. */
export const patientCommand = async (
  { admin }: Pick<TestPractice, "admin">,
  command: PatientCommandInput["command"],
  idempotencyKey: string = randomUUID(),
) => executePatientCommand(admin, { idempotencyKey, command });

/** Registers a patient and returns their id. */
export async function addPatient(
  practice: Pick<TestPractice, "admin">,
  name = "Pat Example",
  over: { readonly dateOfBirth?: string; readonly phone?: string; readonly email?: string } = {},
): Promise<string> {
  const saved = await patientCommand(practice, { kind: "create", patient: { name, ...over } });
  if (!saved.ok) throw new Error(`${name} was not registered: ${saved.code}`);
  return saved.patientId;
}

export type AppointmentCommand = AppointmentCommandInput["command"];
type Book = Extract<AppointmentCommand, { kind: "book" }>;

/** Sends one appointment command. */
export const visitCommand = async (
  { admin }: Pick<TestPractice, "admin">,
  command: AppointmentCommand,
  idempotencyKey: string = randomUUID(),
) => executeAppointmentCommand(admin, { idempotencyKey, command });

/** What booking a visit takes: who, where, what and when. */
export type Wanted = Pick<Book, "patientId" | "providerId" | "locationId" | "appointmentTypeId"> &
  Partial<Book> & { readonly date?: string; readonly time: string };

/** A booking as the screens send it, at the visit type's current version. */
export async function bookingOf(
  { read }: Pick<TestPractice, "read">,
  { date = "2027-01-06", time, ...wanted }: Wanted,
): Promise<Book> {
  const { types } = await read();
  const type = types.find(({ id }) => id === wanted.appointmentTypeId);
  return {
    kind: "book",
    expectedTypeVersion: String(type?.version),
    start: { date, time },
    ...wanted,
  };
}

/** Books a visit that has to fit and returns its id. */
export async function bookVisit(practice: TestPractice, wanted: Wanted): Promise<string> {
  const saved = await visitCommand(practice, await bookingOf(practice, wanted));
  if (!saved.ok) throw new Error(`The visit was not booked: ${saved.code}`);
  return saved.id;
}

/** Cancels a visit nobody has changed since it was booked. */
export async function cancelVisit(practice: Pick<TestPractice, "admin">, id: string) {
  const saved = await visitCommand(practice, {
    kind: "cancel",
    id,
    expectedVersion: "1",
    reason: "No longer needed",
  });
  if (!saved.ok) throw new Error(`The visit was not cancelled: ${saved.code}`);
  return saved;
}

/** A visit as it is stored. */
export async function visitWith({ reader }: Pick<TestPractice, "reader">, id: string) {
  const visit = await readVisit(reader, id);
  if (visit === null) throw new Error("There is no such visit");
  return visit;
}
