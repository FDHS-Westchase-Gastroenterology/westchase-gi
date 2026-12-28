import "server-only";

import type { z } from "zod";

import {
  schedulingSettingsCommandInputSchema,
  settingsCommandOutcomeSchema,
} from "@/domains/scheduling/contract/settings-contracts";
import type {
  SchedulingSettingsCommandInput,
  SettingsCommandOutcome,
} from "@/domains/scheduling/contract/settings-contracts";
import { readPractice } from "@/domains/scheduling/server/practice";
import { SCHEDULING_SIGNING } from "@/domains/scheduling/server/signing";
import { answerWithCode } from "@/platform/medplum/command";
import type { CommandState, Decision } from "@/platform/medplum/command";
import { intentOf } from "@/platform/medplum/command-signature";
import type { Actor } from "@/platform/session/auth";
import { practiceDate } from "@/platform/time/week-calendar";

import { loggedFacts } from "./change";
import type { CommandOf, SettingsState, Settled } from "./change";
import { closeOffice, reopenOffice, saveOfficeDetails, setOfficeActive } from "./office-changes";
import {
  addNewProvider,
  addTimeOff,
  removeTimeOff,
  setProfile,
  setProviderActive,
  setProviderTypes,
  setWeeklyHours,
} from "./provider-changes";
import { deleteType, moveType, saveType, setBookingInterval, setTypeActive } from "./type-changes";

type Command = z.output<typeof schedulingSettingsCommandInputSchema>["command"];

/** What a settings command promises to be. */
export const settingsIntent = (actor: Pick<Actor, "id">, command: Command) =>
  intentOf(SCHEDULING_SIGNING, actor, command, "settings_command");

type Kind = Command["kind"];

const CHANGES: {
  readonly [K in Kind]: (state: SettingsState, command: CommandOf<K>) => Promise<Settled> | Settled;
} = {
  add_provider: addNewProvider,
  set_provider_profile: setProfile,
  retire_provider: setProviderActive,
  restore_provider: setProviderActive,
  set_provider_weekly_hours: setWeeklyHours,
  add_time_off: addTimeOff,
  remove_time_off: removeTimeOff,
  set_provider_types: setProviderTypes,
  save_appointment_type: saveType,
  reorder_appointment_types: moveType,
  set_appointment_type_active: setTypeActive,
  delete_appointment_type: deleteType,
  save_location_details: saveOfficeDetails,
  retire_location: setOfficeActive,
  restore_location: setOfficeActive,
  add_location_closure: closeOffice,
  remove_location_closure: reopenOffice,
  set_booking_interval: setBookingInterval,
};

/** Puts one change into the transaction, or says why it cannot be made. */
const settle = async <K extends Kind>(kind: K, state: SettingsState, command: CommandOf<K>) =>
  CHANGES[kind](state, command);

async function decide(
  { reader, tx, now }: CommandState,
  command: Command,
): Promise<Decision<SettingsCommandOutcome>> {
  const practice = await readPractice(reader);
  const settled = await settle(
    command.kind,
    { reader, tx, now, practice, today: practiceDate(now) },
    command,
  );
  if ("refuse" in settled) return settled;
  const { entity, id, about, partVersion, version, before, after, moved = [] } = settled;
  const { conflicts = [], adjusted = [] } = settled;
  return {
    answer: {
      ok: true,
      entity,
      id,
      version: String(partVersion),
      ...(conflicts.length === 0 ? {} : { conflicts }),
      ...(adjusted.length === 0 ? {} : { adjusted }),
    },
    audit: {
      action: `scheduling.${command.kind}`,
      effect: before === null ? "C" : "U",
      about: [...about, ...moved.map(({ providerId }) => `Practitioner/${providerId}`)],
      details: {
        entity,
        version,
        before: loggedFacts(before),
        after: loggedFacts(after),
        ...(moved.length === 0 ? {} : { moved: moved.map(({ providerId }) => providerId) }),
        // A visit type is several records, so the log names it by the id they share.
        ...(entity === "appointment_type" ? { type_id: id } : {}),
      },
    },
    // A new record has no id until it is saved; the log takes it from what the change is about.
    facts: {
      entity,
      ...(before === null ? {} : { id }),
      version,
      before,
      after,
      moved: moved.map((change) => ({ ...change })),
    },
  };
}

/** Carries out one change to the practice's scheduling settings. Administrators only. */
export async function executeSchedulingSettingsCommand(
  actor: Actor,
  input: Readonly<SchedulingSettingsCommandInput>,
): Promise<SettingsCommandOutcome> {
  const parsed = schedulingSettingsCommandInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { idempotencyKey, command } = parsed.data;
  return answerWithCode({
    identity: "scheduling",
    family: "scheduling",
    actor: { kind: "staff", id: actor.id },
    key: idempotencyKey,
    intent: settingsIntent(actor, command),
    reply: settingsCommandOutcomeSchema,
    allow: (member) => member?.role === "admin",
    refusals: { forbidden: "forbidden", conflict: "idempotency_conflict" },
    decide: async (state) => decide(state, command),
  });
}
