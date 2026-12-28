import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { z } from "zod";

import { billingCommandInputSchema } from "@/domains/billing/contract";
import { billingIntent } from "@/domains/billing/server/commands";
import { clinicalCommandInputSchema } from "@/domains/clinical/contract";
import { clinicalIntent } from "@/domains/clinical/server/commands";
import { patientCommandInputSchema } from "@/domains/patients/contract";
import { patientIntent } from "@/domains/patients/server/commands";
import { requestCommandInputSchema } from "@/domains/requests/contract/command";
import type { RequestCommandInput } from "@/domains/requests/contract/command";
import { requestIntent } from "@/domains/requests/server/commands";
import { appointmentCommandInputSchema } from "@/domains/scheduling/contract/commands";
import {
  dayHoursCommandInputSchema,
  dayHoursUndoInputSchema,
} from "@/domains/scheduling/contract/day-hours-contracts";
import { schedulingSettingsCommandInputSchema } from "@/domains/scheduling/contract/settings-contracts";
import { settingsIntent } from "@/domains/scheduling/server/settings/command";
import { dayHoursIntent, dayHoursUndoIntent } from "@/domains/scheduling/server/settings/day-hours";
import { appointmentIntent } from "@/domains/scheduling/server/visits/command";
import { asJsonArray, asJsonObject, jsonObjectSchema } from "@/platform/json";
import type { Json, JsonObject } from "@/platform/json";
import {
  intentOf as buildIntent,
  LEGACY_EPOCH,
  matchesSignature,
  signIntent,
} from "@/platform/medplum/command-signature";
import type { CommandIntent } from "@/platform/medplum/command-signature";

import recorded from "./command-signature-vectors.json" with { type: "json" };

/* Signatures recorded by running the five original implementations at commit `recordedFrom`,
   with these made-up keys. Receipts keep signatures beside idempotency keys, so a change to any
   of these would turn a retry of finished work into a conflict. Never re-record them. */

const ENVIRONMENTS = {
  configured: { WORKFLOW_COMMAND_HMAC_KEY: "  golden-command-key-not-a-secret  " },
  serviceRole: {
    WORKFLOW_COMMAND_HMAC_KEY: "a key from after the move",
    WORKFLOW_COMMAND_HMAC_LEGACY_KEY: " golden-service-role-not-a-secret ",
  },
} as const;

const vectorsSchema = z.array(
  z.object({
    module: z.enum(["billing", "clinical", "patients", "requests", "scheduling"]),
    operation: z.string(),
    keyMode: z.enum(["configured", "serviceRole"]),
    actorId: z.string().nullable(),
    input: jsonObjectSchema,
    digest: z.string().regex(/^[0-9a-f]{64}$/u),
  }),
);
type Vector = z.output<typeof vectorsSchema>[number];

const vectors = vectorsSchema.parse(recorded.vectors);
const names = [
  "WORKFLOW_COMMAND_HMAC_KEY",
  "WORKFLOW_COMMAND_HMAC_LEGACY_KEY",
  "WORKFLOW_COMMAND_HMAC_RETIRED_KEYS",
] as const;
const saved = names.map((name) => [name, process.env[name]] as const);

/** Requests sign the caller's own field order, which their schema would replace. */
const requestInputSchema = z.custom<RequestCommandInput>(
  (input) => requestCommandInputSchema.safeParse(input).success,
);

/* Versions were numbers when the signatures were recorded and are text now. They are written as
   text to pass today's contracts, and back as numbers before they are signed. */
const mapVersions = (value: Json, change: (version: Json) => Json): Json => {
  const list = asJsonArray(value);
  if (list !== null) return list.map((item) => mapVersions(item, change));
  const object = asJsonObject(value);
  return object === null ? value : versionsIn(object, change);
};
function versionsIn(object: JsonObject, change: (version: Json) => Json): JsonObject {
  return Object.fromEntries(
    Object.entries(object).map(([name, value]) => [
      name,
      /version$/iu.test(name) && value !== null ? change(value) : mapVersions(value, change),
    ]),
  );
}

const withNumbers = ({ signing, fields }: CommandIntent): CommandIntent => ({
  signing,
  fields: (sign) => {
    const signed = fields(sign);
    // The field keeps its place: the order is signed too.
    return { ...signed, command: versionsIn(signed.command, Number) };
  },
});

/** What a recorded input promises to be, by the function that signs it today. */
function intentOf({ module, operation, actorId, input }: Vector): CommandIntent {
  const actor = { id: actorId ?? "00000000-0000-4000-8000-000000000001" };
  const { action: _action, actorEmail: _actorEmail, ...sent } = versionsIn(input, String);
  switch (module) {
    case "billing":
      return billingIntent(actor, billingCommandInputSchema.parse(sent).command);
    case "clinical":
      return clinicalIntent(actor, clinicalCommandInputSchema.parse(sent).command);
    case "patients":
      return patientIntent(actor, patientCommandInputSchema.parse(sent).command);
    case "requests":
      return requestIntent(requestInputSchema.parse(sent));
    case "scheduling":
    default:
      if (operation === "day_hours_undo") {
        const { idempotencyKey: _key, ...undo } = dayHoursUndoInputSchema.parse(sent);
        return dayHoursUndoIntent(actor, undo);
      }
      if (operation === "day_hours_command") {
        return dayHoursIntent(actor, dayHoursCommandInputSchema.parse(sent).command);
      }
      if (operation.startsWith("settings:")) {
        return settingsIntent(actor, schedulingSettingsCommandInputSchema.parse(sent).command);
      }
      return appointmentIntent(actor, appointmentCommandInputSchema.parse(sent).command);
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
    void it(`${vector.module} ${vector.operation} (${vector.keyMode})`, () => {
      Object.assign(process.env, ENVIRONMENTS[vector.keyMode]);
      const intent = withNumbers(intentOf(vector));
      if (vector.keyMode === "configured") {
        assert.equal(signIntent(intent)?.digest, vector.digest);
      }
      const epoch =
        vector.keyMode === "configured" ? (signIntent(intent)?.epoch ?? "") : LEGACY_EPOCH;
      assert.ok(matchesSignature(intent, { epoch, digest: vector.digest }));
      const other = { ...intent, signing: { ...intent.signing, label: "other-command" } as const };
      assert.ok(!matchesSignature(other, { epoch, digest: vector.digest }));
    });
  }

  void it("signs nothing without a key, and proves nothing about a key that is gone", () => {
    const intent = {
      signing: { label: "billing-command" },
      fields: () => ({ command: {} }),
    } as const;
    process.env.WORKFLOW_COMMAND_HMAC_KEY = "the first key";
    const first = signIntent(intent);
    assert.ok(first !== null);
    process.env.WORKFLOW_COMMAND_HMAC_KEY = "the second key";
    assert.ok(!matchesSignature(intent, first));
    process.env.WORKFLOW_COMMAND_HMAC_RETIRED_KEYS = "another key, the first key";
    assert.ok(matchesSignature(intent, first));
    process.env.WORKFLOW_COMMAND_HMAC_KEY = " ";
    assert.equal(signIntent(intent), null);
  });

  void it("orders intentOf fields consistently with and without action", () => {
    const withoutAction = buildIntent({ label: "billing-command" }, { id: "staff-1" }, { a: 1 });
    assert.deepEqual(Object.keys(withoutAction.fields(() => "")), ["actorId", "command"]);
    assert.deepEqual(
      withoutAction.fields(() => ""),
      { actorId: "staff-1", command: { a: 1 } },
    );

    const withAction = buildIntent(
      { label: "staff-command" },
      { id: "staff-1" },
      { a: 1 },
      "invite",
    );
    assert.deepEqual(Object.keys(withAction.fields(() => "")), ["actorId", "action", "command"]);
    assert.deepEqual(
      withAction.fields(() => ""),
      {
        actorId: "staff-1",
        action: "invite",
        command: { a: 1 },
      },
    );
  });
});
