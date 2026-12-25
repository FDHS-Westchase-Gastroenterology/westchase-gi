import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { z } from "zod";

import { schedulingInputSchema } from "@/domains/scheduling/contract/commands";
import { signCommand, signText } from "@/platform/database/command-signature";
import { jsonObjectSchema, jsonSchema } from "@/platform/json";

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

const SIGNING = {
  billing: { label: "billing-command" },
  clinical: { label: "clinical-command" },
  patients: { label: "patient-command" },
  requests: { label: "request-command", derivesKey: true },
  scheduling: {
    label: "scheduling-command",
    omitWhenNull: ["requestVersion", "callAgainOn", "requestOutcome"],
  },
} as const;

const vectorsSchema = z.array(
  z.object({
    module: z.enum(["billing", "clinical", "patients", "requests", "scheduling"]),
    operation: z.string(),
    keyMode: z.enum(["configured", "serviceRole"]),
    actorId: z.string().nullable(),
    input: z.looseObject({ note: z.string().optional(), action: z.string().optional() }),
    label: z.string(),
    canonical: z.string(),
    digest: z.string().regex(/^[0-9a-f]{64}$/u),
  }),
);
const intentSchema = z.record(z.string(), jsonSchema).and(z.object({ command: jsonObjectSchema }));

const vectors = vectorsSchema.parse(recorded.vectors);
const names = ["WORKFLOW_COMMAND_HMAC_KEY", "SUPABASE_SERVICE_ROLE_KEY"] as const;
const saved = names.map((name) => [name, process.env[name]] as const);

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
    assert.equal(vectors.length, 60);
  });

  for (const vector of vectors) {
    void it(`${vector.module} ${vector.operation} (${vector.keyMode}) signs as it always has`, () => {
      Object.assign(process.env, ENVIRONMENTS[vector.keyMode]);
      const signing = SIGNING[vector.module];
      assert.equal(vector.label, `wgi:${signing.label}:v1\0`);
      const intent = intentSchema.parse(JSON.parse(vector.canonical));
      assert.equal(signCommand(signing, intent), vector.digest);

      if (vector.input.note !== undefined) {
        assert.equal(signText(signing, vector.input.note), intent.noteHmac);
      }
      // The coordination fields a caller left out are null once parsed, and are not signed.
      const scheduling = schedulingInputSchema.safeParse(vector.input);
      if (vector.module === "scheduling" && scheduling.success && "command" in scheduling.data) {
        const { action, command } = scheduling.data;
        assert.equal(
          signCommand(signing, { actorId: vector.actorId, action, command }),
          vector.digest,
        );
      }
    });
  }

  void it("signs nothing without a key", () => {
    for (const name of names) process.env[name] = " ";
    assert.equal(signText(SIGNING.requests, "text"), null);
    assert.equal(signCommand(SIGNING.billing, { command: {} }), null);
  });
});
