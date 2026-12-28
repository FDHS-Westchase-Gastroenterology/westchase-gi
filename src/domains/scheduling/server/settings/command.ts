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
import { answerCommand } from "@/platform/medplum/command";
import type { CommandState, Decision } from "@/platform/medplum/command";
import type { CommandIntent } from "@/platform/medplum/command-signature";
import type { Actor } from "@/platform/session/auth";
import { practiceDate } from "@/platform/time/week-calendar";

import { loggedFacts } from "./change";
import type { SettingsState, Settled } from "./change";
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
export const settingsIntent = (actor: Pick<Actor, "id">, command: Command): CommandIntent => ({
  signing: SCHEDULING_SIGNING,
  fields: () => ({ actorId: actor.id, action: "settings_command", command }),
});

/** Puts one change into the transaction, or says why it cannot be made. */
async function settle(state: SettingsState, command: Command): Promise<Settled> {
  switch (command.kind) {
    case "add_provider":
      return addNewProvider(state, command);
    case "set_provider_profile":
      return setProfile(state, command);
    case "retire_provider":
    case "restore_provider":
      return setProviderActive(state, command);
    case "set_provider_weekly_hours":
      return setWeeklyHours(state, command);
    case "add_time_off":
      return addTimeOff(state, command);
    case "remove_time_off":
      return removeTimeOff(state, command);
    case "set_provider_types":
      return setProviderTypes(state, command);
    case "save_appointment_type":
      return saveType(state, command);
    case "reorder_appointment_types":
      return moveType(state, command);
    case "set_appointment_type_active":
      return setTypeActive(state, command);
    case "delete_appointment_type":
      return deleteType(state, command);
    case "save_location_details":
      return saveOfficeDetails(state, command);
    case "retire_location":
    case "restore_location":
      return setOfficeActive(state, command);
    case "add_location_closure":
      return closeOffice(state, command);
    case "remove_location_closure":
      return reopenOffice(state, command);
    case "set_booking_interval":
      return setBookingInterval(state, command);
    default:
      return command satisfies never;
  }
}

async function decide(
  { reader, tx, now }: CommandState,
  command: Command,
): Promise<Decision<SettingsCommandOutcome>> {
  const practice = await readPractice(reader);
  const settled = await settle({ reader, tx, now, practice, today: practiceDate(now) }, command);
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
  return answerCommand(
    {
      identity: "scheduling",
      family: "scheduling",
      actor: { kind: "staff", id: actor.id },
      key: idempotencyKey,
      intent: settingsIntent(actor, command),
      reply: settingsCommandOutcomeSchema,
      allow: (member) => member?.role === "admin",
      refusals: {
        forbidden: { ok: false, code: "forbidden" },
        conflict: { ok: false, code: "idempotency_conflict" },
      },
      decide: async (state) => decide(state, command),
    },
    { pending: { ok: false, code: "pending" }, unavailable: { ok: false, code: "unavailable" } },
  );
}
