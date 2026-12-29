"use server";

import { revalidatePath } from "next/cache";

import { requireRole } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";

import type {
  WeekAppointmentCommand,
  WeekAppointmentDetail,
  WeekBookCommand,
  WeekRescheduleTimes,
} from "./contract/appointment-card";
import type { SchedulingCommandOutcome, SchedulingFailureCode } from "./contract/commands";
import type {
  DayHoursCommandInput,
  DayHoursCommandOutcome,
  DayHoursOutcome,
  DayHoursUndoInput,
  DayHoursUndoOutcome,
} from "./contract/day-hours-contracts";
import type {
  SchedulingSettingsCommandInput,
  SettingsCommandOutcome,
} from "./contract/settings-contracts";
import { saveWeekProvider } from "./server/calendar/week-provider";
import { executeSchedulingSettingsCommand } from "./server/settings/command";
import { executeDayHoursCommand, undoDayHoursChange } from "./server/settings/day-hours";
import { readDayHours } from "./server/settings/day-hours-read";
import { readAvailability } from "./server/visits/availability";
import { executeAppointmentCommand } from "./server/visits/command";
import { readAppointmentDetail } from "./server/visits/visit-read";

/* The Schedule's server actions: every action checks the actor via requireRole and returns a
   typed outcome rather than throwing. */

interface Failure {
  readonly ok: false;
  readonly code: SchedulingFailureCode;
}

const withStaff = async <Answer>(run: (session: Actor) => Promise<Answer>): Promise<Answer> =>
  run(await requireRole("staff", { unauthenticated: "throw" }));

const withAdmin = async <Answer>(
  run: (session: Actor) => Promise<Answer>,
): Promise<Answer | Failure> =>
  withStaff(async (session) =>
    session.role === "admin" ? run(session) : { ok: false, code: "forbidden" },
  );

const withAdminWrite = async <Answer extends { readonly ok: boolean; readonly dryRun?: boolean }>(
  run: (session: Actor) => Promise<Answer>,
): Promise<Answer | Failure> =>
  withAdmin(async (session) => {
    const outcome = await run(session);
    if (outcome.ok && outcome.dryRun !== true) {
      revalidatePath("/admin/settings", "layout");
      changed();
    }
    return outcome;
  });

function changed() {
  revalidatePath("/admin/schedule");
  revalidatePath("/admin");
}

export async function rememberWeekProvider(
  providerId: string,
): Promise<{ readonly ok: true } | Failure> {
  return withStaff(async (session) => {
    const outcome = await saveWeekProvider(session, providerId);
    return outcome.ok ? { ok: true } : { ok: false, code: outcome.code };
  });
}

export type WeekAppointmentOutcome =
  | { readonly ok: true; readonly detail: WeekAppointmentDetail }
  | Failure;

export async function readWeekAppointment(id: string): Promise<WeekAppointmentOutcome> {
  return withStaff(async (session) => readAppointmentDetail(session, id));
}

interface WeekCommandRequest {
  readonly state: string;
  readonly version: string;
  readonly callAgainAt: string | null;
}

export type WeekCommandOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly version: string;
      readonly request: WeekCommandRequest | null;
    }
  | Failure;

function landed(outcome: SchedulingCommandOutcome): WeekCommandOutcome {
  if (!outcome.ok) return { ok: false, code: outcome.code };
  changed();
  const { request } = outcome;
  return {
    ok: true,
    id: outcome.id,
    version: outcome.version,
    request:
      request === undefined
        ? null
        : { state: request.state, version: request.version, callAgainAt: request.callAgainAt },
  };
}

const runAppointmentCommand = async (
  idempotencyKey: string,
  command: Parameters<typeof executeAppointmentCommand>[1]["command"],
): Promise<WeekCommandOutcome> =>
  withStaff(async (session) =>
    landed(await executeAppointmentCommand(session, { idempotencyKey, command })),
  );

export async function weekAppointmentCommand(
  input: Readonly<{ idempotencyKey: string; command: WeekAppointmentCommand }>,
): Promise<WeekCommandOutcome> {
  return runAppointmentCommand(input.idempotencyKey, input.command);
}

type WeekRescheduleOutcome = { readonly ok: true; readonly times: WeekRescheduleTimes } | Failure;

export async function readRescheduleTimes(
  input: Readonly<{ appointmentId: string; providerId: string; locationId: string; date: string }>,
): Promise<WeekRescheduleOutcome> {
  return withStaff(async (session) => {
    const read = await readAvailability(session, { ...input, appointmentTypeId: null });
    if (!read.ok) return { ok: false, code: read.code };
    return {
      ok: true,
      times: {
        date: read.date,
        slots: read.slots.map(({ startsAt, time }) => ({ startsAt, time })),
      },
    };
  });
}

export async function bookOpenTime(
  input: Readonly<{ idempotencyKey: string; command: WeekBookCommand }>,
): Promise<WeekCommandOutcome> {
  return runAppointmentCommand(input.idempotencyKey, {
    kind: "book",
    ...input.command,
    sourceRequestId: null,
    requestVersion: null,
  });
}

export async function undoAppointmentChange(
  input: Readonly<{
    idempotencyKey: string;
    id: string;
    expectedVersion: string;
    requestVersion?: string | null;
  }>,
): Promise<WeekCommandOutcome> {
  return runAppointmentCommand(input.idempotencyKey, {
    kind: "undo",
    id: input.id,
    expectedVersion: input.expectedVersion,
    requestVersion: input.requestVersion ?? null,
  });
}

export async function applySettingsCommand(
  input: Readonly<SchedulingSettingsCommandInput>,
): Promise<SettingsCommandOutcome> {
  return withAdminWrite(async (session) => executeSchedulingSettingsCommand(session, input));
}

export async function readDayHoursFor(date: string): Promise<DayHoursOutcome> {
  return withAdmin(async (session) => readDayHours(session, date));
}

export async function setDayHours(
  input: Readonly<DayHoursCommandInput>,
): Promise<DayHoursCommandOutcome> {
  return withAdminWrite(async (session) => executeDayHoursCommand(session, input));
}

export async function undoDayHours(
  input: Readonly<DayHoursUndoInput>,
): Promise<DayHoursUndoOutcome> {
  return withAdminWrite(async (session) => undoDayHoursChange(session, input));
}
