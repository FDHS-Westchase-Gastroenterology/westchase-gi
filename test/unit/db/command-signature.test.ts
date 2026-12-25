import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import { billingCommandInputSchema } from "@/domains/billing/contract";
import { executeBillingCommand } from "@/domains/billing/server/service";
import { clinicalCommandInputSchema } from "@/domains/clinical/contract";
import { executeClinicalCommand } from "@/domains/clinical/server/service";
import { patientCommandInputSchema } from "@/domains/patients/contract";
import { executePatientCommand } from "@/domains/patients/server/commands";
import { requestCommandInputSchema } from "@/domains/requests/contract/command";
import type { RequestCommandInput } from "@/domains/requests/contract/command";
import { executeRequestCommand } from "@/domains/requests/server/commands";
import { appointmentCommandInputSchema } from "@/domains/scheduling/contract/commands";
import {
  dayHoursCommandInputSchema,
  dayHoursUndoInputSchema,
} from "@/domains/scheduling/contract/day-hours-contracts";
import { schedulingSettingsCommandInputSchema } from "@/domains/scheduling/contract/settings-contracts";
import {
  executeAppointmentCommand,
  executeDayHoursCommand,
  executeSchedulingSettingsCommand,
  undoDayHoursChange,
} from "@/domains/scheduling/server/service";
import { signCommand, signText } from "@/platform/database/command-signature";
import type { ServiceClient } from "@/platform/database/service-client";
import type { Actor } from "@/platform/session/auth";

import recorded from "./command-signature-vectors.json" with { type: "json" };

/* Signatures recorded by running the five original implementations at commit `recordedFrom`,
   with these made-up keys. The database keeps signatures beside idempotency keys, so a change
   to any of these would turn a retry of finished work into a conflict. Never re-record them. */

const ENVIRONMENTS = {
  configured: {
    WORKFLOW_COMMAND_HMAC_KEY: "  golden-command-key-not-a-secret  ",
    SUPABASE_SERVICE_ROLE_KEY: "golden-service-role-not-a-secret",
  },
  serviceRole: {
    WORKFLOW_COMMAND_HMAC_KEY: "   ",
    SUPABASE_SERVICE_ROLE_KEY: " golden-service-role-not-a-secret ",
  },
} as const;

const vectorsSchema = z.array(
  z.object({
    module: z.enum(["billing", "clinical", "patients", "requests", "scheduling"]),
    operation: z.string(),
    keyMode: z.enum(["configured", "serviceRole"]),
    actorId: z.string().nullable(),
    input: z.looseObject({ idempotencyKey: z.string(), note: z.string().optional() }),
    rpc: z.string(),
    digest: z.string().regex(/^[0-9a-f]{64}$/u),
  }),
);
type Vector = z.output<typeof vectorsSchema>[number];

const sentSchema = z.looseObject({ p_idempotency_key: z.string(), p_fingerprint: z.string() });

/** Requests sign the caller's own field order, which their schema would replace. */
const requestInputSchema = z.custom<RequestCommandInput>(
  (input) => requestCommandInputSchema.safeParse(input).success,
);

const vectors = vectorsSchema.parse(recorded.vectors);
const names = ["WORKFLOW_COMMAND_HMAC_KEY", "SUPABASE_SERVICE_ROLE_KEY"] as const;
const saved = names.map((name) => [name, process.env[name]] as const);

/** A database that keeps what it was sent and refuses it. */
function recordingDatabase() {
  const sent: { rpc: string | undefined; body: z.output<typeof sentSchema> }[] = [];
  const db = createClient("https://database.example.test", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (url, init) => {
        const { pathname } = new URL(url instanceof Request ? url.url : url);
        const body = sentSchema.parse(JSON.parse(z.string().parse(init?.body)));
        sent.push({ rpc: pathname.split("/").at(-1), body });
        return Promise.resolve(Response.json({ ok: false, code: "unavailable" }));
      },
    },
  });
  return { db, sent };
}

/** Runs a recorded input through the command function staff actions use today. */
async function execute(
  { module, operation, input: { action: _action, actorEmail: _actorEmail, ...input } }: Vector,
  actor: Actor,
  db: ServiceClient,
): Promise<{ readonly ok: boolean }> {
  switch (module) {
    case "billing":
      return executeBillingCommand(actor, billingCommandInputSchema.parse(input), db);
    case "clinical":
      return executeClinicalCommand(actor, clinicalCommandInputSchema.parse(input), db);
    case "patients":
      return executePatientCommand(actor, patientCommandInputSchema.parse(input), db);
    case "requests":
      return executeRequestCommand(actor, requestInputSchema.parse(input), undefined, db);
    case "scheduling":
    default:
      if (operation === "day_hours_undo")
        return undoDayHoursChange(actor, dayHoursUndoInputSchema.parse(input), db);
      if (operation === "day_hours_command")
        return executeDayHoursCommand(actor, dayHoursCommandInputSchema.parse(input), db);
      if (operation.startsWith("settings:"))
        return executeSchedulingSettingsCommand(
          actor,
          schedulingSettingsCommandInputSchema.parse(input),
          db,
        );
      return executeAppointmentCommand(actor, appointmentCommandInputSchema.parse(input), db);
  }
}

void describe("command signatures", () => {
  after(() => {
    for (const [name, value] of saved) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  });

  void it("covers all five areas under both keys", () => {
    const seen = new Set(vectors.map((vector) => `${vector.module} ${vector.keyMode}`));
    assert.equal(seen.size, 10);
    assert.equal(vectors.length, 58);
  });

  for (const vector of vectors) {
    void it(`${vector.module} ${vector.operation} (${vector.keyMode})`, async () => {
      Object.assign(process.env, ENVIRONMENTS[vector.keyMode]);
      const { db, sent } = recordingDatabase();
      const id = vector.actorId ?? "00000000-0000-4000-8000-000000000001";
      await execute(vector, { id, email: "staff@mock.com", role: "admin" }, db);

      assert.deepEqual(
        sent.map(({ rpc, body }) => [rpc, body.p_idempotency_key, body.p_fingerprint]),
        [[vector.rpc, vector.input.idempotencyKey, vector.digest]],
      );
    });
  }

  void it("signs nothing without a key", () => {
    for (const name of names) process.env[name] = " ";
    assert.equal(signText({ label: "request-command", derivesKey: true }, "text"), null);
    assert.equal(signCommand({ label: "billing-command" }, { command: {} }), null);
  });
});
