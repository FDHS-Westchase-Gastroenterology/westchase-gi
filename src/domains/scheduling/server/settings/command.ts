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
import { readPractice, SCHEDULING_SIGNING } from "@/domains/scheduling/server/practice";
import { connectAs } from "@/platform/medplum/clients";
import { answerCommand, failed } from "@/platform/medplum/command";
import type { CommandState, Decision } from "@/platform/medplum/command";
import { intentOf } from "@/platform/medplum/command-signature";
import type { CommandIntent } from "@/platform/medplum/command-signature";
import { isOutage, logFailure, MedplumFailure } from "@/platform/medplum/failure";
import { consistently } from "@/platform/medplum/revision";
import { FhirReader } from "@/platform/medplum/search";
import { Transaction } from "@/platform/medplum/transaction";
import type { Actor } from "@/platform/session/auth";
import { readMember } from "@/platform/session/member";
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
export const settingsIntent = (actor: Pick<Actor, "id">, command: Command) =>
  intentOf(SCHEDULING_SIGNING, actor, command, "settings_command");

function settle(state: SettingsState, command: Command): Promise<Settled> | Settled {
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
    default:
      return setBookingInterval(state, command);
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
        ...(entity === "appointment_type" ? { type_id: id } : {}),
      },
    },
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

interface AdminFailure {
  readonly ok: false;
  readonly code:
    | "forbidden"
    | "idempotency_conflict"
    | "invalid_command"
    | "pending"
    | "unavailable";
}

async function previewAdminCommand<Answer>(
  actorId: string,
  decidePreview: (state: CommandState) => Promise<Decision<Answer>>,
): Promise<Answer | AdminFailure> {
  try {
    const reader = new FhirReader(await connectAs("scheduling"));
    const member = await readMember(reader, actorId);
    if (member?.role !== "admin") return failed("forbidden");
    const decision = await consistently(reader, async () =>
      decidePreview({ reader, tx: new Transaction(), now: new Date(), member }),
    );
    return "refuse" in decision ? decision.refuse : decision.answer;
  } catch (error) {
    if (!isOutage(error) && !(error instanceof MedplumFailure)) throw error;
    logFailure("scheduling preview", error);
    return failed("unavailable");
  }
}

/** Runs an admin-only scheduling command after schema validation; dry-runs bypass the write ledger. */
export async function runAdminSchedulingCommand<
  Input extends { readonly idempotencyKey: string },
  Answer,
>(
  actor: Actor,
  raw: unknown,
  spec: {
    readonly schema: z.ZodType<Input>;
    readonly reply: z.ZodType<Answer>;
    readonly intent: (parsed: Input) => CommandIntent;
    readonly isDryRun?: (parsed: Input) => boolean;
    readonly decide: (state: CommandState, parsed: Input) => Promise<Decision<Answer>>;
  },
): Promise<Answer | AdminFailure> {
  const parsed = spec.schema.safeParse(raw);
  if (!parsed.success) return failed("invalid_command");
  if (spec.isDryRun?.(parsed.data) === true) {
    return previewAdminCommand(actor.id, async (state) => spec.decide(state, parsed.data));
  }
  return answerCommand<Answer | AdminFailure>(
    {
      identity: "scheduling",
      family: "scheduling",
      actor: { kind: "staff", id: actor.id },
      key: parsed.data.idempotencyKey,
      intent: spec.intent(parsed.data),
      reply: spec.reply,
      allow: (member) => member?.role === "admin",
      refusals: { forbidden: failed("forbidden"), conflict: failed("idempotency_conflict") },
      decide: async (state) => spec.decide(state, parsed.data),
    },
    { pending: failed("pending"), unavailable: failed("unavailable") },
  );
}

/** Carries out one change to the practice's scheduling settings. Administrators only. */
export async function executeSchedulingSettingsCommand(
  actor: Actor,
  input: Readonly<SchedulingSettingsCommandInput>,
): Promise<SettingsCommandOutcome> {
  return runAdminSchedulingCommand(actor, input, {
    schema: schedulingSettingsCommandInputSchema,
    reply: settingsCommandOutcomeSchema,
    intent: ({ command }) => settingsIntent(actor, command),
    isDryRun: ({ command }) => "dryRun" in command && command.dryRun,
    decide: async (state, { command }) => decide(state, command),
  });
}
