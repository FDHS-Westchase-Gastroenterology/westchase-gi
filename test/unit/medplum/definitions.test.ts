import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { parseFhirPath, validateResource } from "@medplum/core";
import { readJson, SEARCH_PARAMETER_BUNDLE_FILES } from "@medplum/definitions";
import type {
  Appointment,
  AuditEvent,
  Basic,
  ChargeItem,
  Communication,
  DocumentReference,
  Patient,
  QuestionnaireResponse,
  Slot,
  Task,
} from "@medplum/fhirtypes";
import { z } from "zod";

import {
  OPERATOR_IDENTITIES,
  SERVICE_IDENTITIES,
  WORKER_IDENTITIES,
} from "@/platform/medplum/clients";
import { codeable, extCode, extInteger, extReference, recordCode } from "@/platform/medplum/fhir";
import { FHIR_BASE, IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";

import { checkVocabulary, loadDefinitions, profileOf } from "../../../medplum/local/definitions";
import {
  allDefinitions,
  definitionsDigest,
  readExtensions,
  readManifest,
  readPolicies,
  readProfiles,
  readSearches,
  readSettings,
  readTerminology,
} from "../../../medplum/operator/definitions";

/* The definitions against the code that relies on them. The local server refuses every record that
   breaks a profile or uses a word nobody defined, so the domain suites prove that what the app
   writes fits. This file proves the rest: that the definitions are valid, complete and current. */

loadDefinitions();

const SOURCES = ["src/", "workers/", "medplum/operator/", "medplum/importer/"].flatMap((folder) =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/u.test(file))
    .map((file) => readFileSync(`${folder}${file}`, "utf8")),
);
const isUsed = (name: string) => SOURCES.some((source) => source.includes(`"${name}"`));

const PATIENT = { reference: "Patient/0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0001" };
const AT = "2027-01-04T14:00:00.000Z";
const LATER = "2027-01-04T15:00:00.000Z";

void describe("the definitions", () => {
  void it("are valid FHIR, each under an address of its own", () => {
    const definitions = allDefinitions();
    for (const definition of definitions) {
      assert.doesNotThrow(() => validateResource(definition), definition.url);
    }
    const addresses = definitions.map(({ resourceType, url }) => `${resourceType} ${url ?? ""}`);
    assert.equal(new Set(addresses).size, addresses.length);
    assert.ok(definitions.every(({ url }) => url?.startsWith(`${FHIR_BASE}/`) === true));
  });

  void it("are the ones the app is built with", () => {
    const { digest, canonical } = readManifest();
    assert.equal(digest, definitionsDigest(), "run `npm run medplum -- manifest`");
    assert.equal(canonical, FHIR_BASE);
  });

  void it("name nothing the app does not use", () => {
    const names = readExtensions().flatMap(({ name, parts }) => [
      name,
      ...Object.keys(parts ?? {}),
    ]);
    assert.deepEqual(
      names.filter((name) => !isUsed(name)),
      [],
    );
  });

  void it("list every system and every kind of record", () => {
    const terminology = new Map(readTerminology().map((entry) => [entry.system, entry]));
    assert.deepEqual(
      Object.values(SYSTEM).toSorted(),
      [...terminology.keys()].map((system) => `${FHIR_BASE}/${system}`).toSorted(),
    );
    assert.deepEqual(
      Object.keys(terminology.get("record")?.codes ?? {}).toSorted(),
      Object.values(RECORD).toSorted(),
    );
  });

  void it("search only by what the server has", () => {
    const bundleSchema = z.object({
      entry: z.array(
        z.object({
          resource: z.object({ code: z.string(), base: z.array(z.string()).optional() }),
        }),
      ),
    });
    const known = new Set(
      SEARCH_PARAMETER_BUNDLE_FILES.flatMap((file) =>
        bundleSchema
          .parse(readJson(file))
          .entry.flatMap(({ resource: { code, base = [] } }) =>
            base.map((type) => `${type}.${code}`),
          ),
      ),
    );
    const ofEveryType = new Set(["_filter", "_id", "_lastUpdated"]);
    const unknown = Object.entries(readSearches()).flatMap(([type, codes]) =>
      codes.filter((code) => !ofEveryType.has(code) && !known.has(`${type}.${code}`)),
    );
    assert.deepEqual(unknown, []);
  });

  void it("turn on what the app depends on, and registration, event logs, and names in events off", () => {
    const { server, project } = readSettings();
    assert.deepEqual(server, {
      registerEnabled: false,
      saveAuditEvents: true,
      logAuditEvents: false,
    });
    assert.equal(project.strictMode, true);
    assert.deepEqual(project.features, ["transaction-bundles"]);
    assert.deepEqual(project.setting, [
      { name: "mfaRequired", valueBoolean: true },
      // An event of the server's own would otherwise show the name of the patient it is about.
      { name: "redactAuditEvents", valueBoolean: true },
    ]);
  });
});

void describe("the access policies", () => {
  const policies = readPolicies();

  void it("are one for each identity and each role, and one for whoever has none", () => {
    const names = [
      ...[...SERVICE_IDENTITIES, ...WORKER_IDENTITIES, ...OPERATOR_IDENTITIES],
      ...["staff", "portal-administrator", "nobody"],
    ];
    assert.deepEqual([...policies.keys()].toSorted(), names.toSorted());
    assert.equal(policies.get("nobody")?.resource, undefined);
  });

  void it("name every type and every interaction, and let nobody purge", () => {
    for (const [name, { resource = [] }] of policies) {
      for (const rule of resource) {
        const { resourceType, interaction = [] } = rule;
        assert.notEqual(resourceType, "*", name);
        assert.ok(interaction.length > 0 && !("readonly" in rule), `${name}: ${resourceType}`);
        const isRemoval = interaction.includes("delete");
        assert.ok(!isRemoval || (name === "scheduling" && resourceType === "Slot"), name);
      }
    }
  });

  void it("let whoever writes look up the profiles they are held to", () => {
    for (const [name, { resource = [] }] of policies) {
      const isWriter = resource.some(
        ({ interaction = [] }) => interaction.includes("create") || interaction.includes("update"),
      );
      const seesProfiles = resource.some(
        ({ resourceType }) => resourceType === "StructureDefinition",
      );
      assert.equal(seesProfiles, isWriter, name);
    }
  });

  void it("let every command move the revision on by the same rule, the check only close it, and the importer never open it", () => {
    const rules = [...policies].flatMap(([name, { resource = [] }]) =>
      resource
        .filter(
          ({ criteria, interaction = [] }) =>
            criteria?.includes("|practice-revision") === true && interaction.includes("update"),
        )
        .map(({ writeConstraint }) => ({ name, rule: JSON.stringify(writeConstraint) })),
    );
    const isCommand = (name: string) => !["definitions-check", "importer"].includes(name);
    const ofCommands = rules.filter(({ name }) => isCommand(name));
    assert.equal(new Set(ofCommands.map(({ rule }) => rule)).size, 1);
    assert.match(ofCommands[0].rule, /%after.+writes-held-at'\)\.empty\(\).+definitions-digest/u);
    const ofCheck = rules.find(({ name }) => name === "definitions-check");
    assert.match(ofCheck?.rule ?? "", /^[^&]+%after.+writes-held-at'\)\.exists\(\) and /u);
    const ofImporter = rules.find(({ name }) => name === "importer");
    assert.match(
      ofImporter?.rule ?? "",
      /%before.+writes-held-at'\)\.exists\(\) and %before.+writes-held-at'\)\.value = %after/u,
    );
  });

  void it("are written in rules the server can read", () => {
    const rules = [
      ...[...policies.values()].flatMap(({ resource = [] }) =>
        resource.flatMap(({ writeConstraint = [] }) =>
          writeConstraint.map(({ expression }) => expression ?? ""),
        ),
      ),
      ...readProfiles().flatMap((profile) => profile.rules.map(({ expression }) => expression)),
    ];
    for (const rule of rules) assert.doesNotThrow(() => parseFhirPath(rule), rule);
  });
});

type Kept =
  | Appointment
  | AuditEvent
  | Basic
  | ChargeItem
  | Communication
  | DocumentReference
  | Patient
  | QuestionnaireResponse
  | Slot
  | Task;

/** For each rule a record that breaks it, and nothing else. */
const BROKEN: Readonly<Record<string, Kept>> = {
  "wgi-practice-record-1": { resourceType: "Basic", code: codeable(SYSTEM.record, "note") },
  "wgi-practice-record-2": { resourceType: "Basic", code: recordCode(RECORD.revision) },
  "wgi-practice-record-3": { resourceType: "Basic", code: recordCode(RECORD.receipt) },
  "wgi-practice-record-4": { resourceType: "Basic", code: recordCode(RECORD.ledgerEntry) },
  "wgi-practice-record-5": { resourceType: "Basic", code: recordCode(RECORD.staffIntent) },
  "wgi-practice-record-6": { resourceType: "Basic", code: recordCode(RECORD.hold) },
  "wgi-practice-record-7": {
    resourceType: "Basic",
    code: recordCode(RECORD.externalIntent),
    extension: [...extCode("change-kind", "add"), ...extCode("change-state", "pending")],
  },
  "wgi-appointment-request-1": {
    resourceType: "Task",
    status: "requested",
    intent: "order",
    code: codeable(SYSTEM.task, "chore"),
  },
  "wgi-appointment-request-2": {
    resourceType: "Task",
    status: "requested",
    intent: "order",
    authoredOn: AT,
    code: codeable(SYSTEM.task, "appointment-request"),
    focus: { reference: "QuestionnaireResponse/1" },
    extension: [...extInteger("request-version", 1), ...extReference("requester", "Person", "1")],
  },
  "wgi-appointment-answers-1": { resourceType: "QuestionnaireResponse", status: "completed" },
  "wgi-visit-1": {
    resourceType: "Appointment",
    status: "booked",
    start: AT,
    end: AT,
    participant: [{ actor: PATIENT, status: "accepted" }],
  },
  "wgi-visit-2": {
    resourceType: "Appointment",
    status: "booked",
    start: AT,
    end: LATER,
    participant: [
      { actor: PATIENT, status: "accepted" },
      { actor: { reference: "Patient/2" }, status: "accepted" },
    ],
  },
  "wgi-held-time-1": {
    resourceType: "Slot",
    status: "busy",
    start: LATER,
    end: AT,
    schedule: { reference: "Schedule/1" },
  },
  "wgi-evidence-1": {
    resourceType: "AuditEvent",
    type: { system: SYSTEM.audit, code: "access" },
    subtype: [{ system: SYSTEM.action, code: "requests.list" }],
    recorded: AT,
    agent: [{ requestor: true }],
    source: { observer: { display: "test" } },
  },
  "wgi-evidence-2": {
    resourceType: "AuditEvent",
    type: { system: SYSTEM.audit, code: "business" },
    subtype: [{ system: SYSTEM.action, code: "appointment.book" }],
    recorded: AT,
    agent: [{ requestor: true }, { requestor: false }],
    source: { observer: { display: "test" } },
  },
  "wgi-notice-1": {
    resourceType: "Communication",
    status: "preparation",
    category: [codeable(SYSTEM.delivery, "new-request")],
  },
  "wgi-notice-2": {
    resourceType: "Communication",
    status: "preparation",
    category: [codeable(SYSTEM.delivery, "new-request")],
    subject: PATIENT,
    extension: [...extCode("delivery-state", "pending")],
  },
  "wgi-clinical-record-1": {
    resourceType: "DocumentReference",
    status: "current",
    docStatus: "amended",
    type: codeable(SYSTEM.clinicalKind, "note"),
    subject: PATIENT,
    content: [{ attachment: { contentType: "text/plain" } }],
    extension: [...extInteger("record-version", 1)],
  },
  "wgi-clinical-record-2": {
    resourceType: "DocumentReference",
    status: "current",
    docStatus: "final",
    type: codeable(SYSTEM.clinicalKind, "note"),
    subject: PATIENT,
    content: [{ attachment: { contentType: "text/plain" } }],
    extension: [...extInteger("record-version", 1)],
  },
  "wgi-clinical-record-3": {
    resourceType: "DocumentReference",
    status: "current",
    docStatus: "entered-in-error",
    type: codeable(SYSTEM.clinicalKind, "note"),
    subject: PATIENT,
    content: [{ attachment: { contentType: "text/plain" } }],
    extension: [...extInteger("record-version", 1)],
  },
  "wgi-charge-1": {
    resourceType: "ChargeItem",
    status: "billed",
    code: codeable(SYSTEM.ledgerKind, "charge"),
    subject: PATIENT,
  },
};

void describe("the profiles", () => {
  for (const { type, rules } of readProfiles()) {
    for (const { key, rule } of rules) {
      void it(`refuse a ${type} that breaks "${rule}"`, () => {
        const broken = BROKEN[key];
        assert.equal(broken.resourceType, type, key);
        assert.doesNotThrow(() => validateResource(broken), "FHIR itself takes it");
        const profile = profileOf(type);
        assert.throws(() => validateResource(broken, { profile }), new RegExp(`${key} `, "u"));
      });
    }
  }
});

void describe("the local server's vocabulary", () => {
  void it("refuses what nobody defined, on whatever part of a record", () => {
    const patient = { resourceType: "Patient" } as const;
    const url = (name: string) => `${FHIR_BASE}/StructureDefinition/${name}`;
    const wrong: readonly Kept[] = [
      { ...patient, extension: [{ url: url("no-such-thing"), valueString: "x" }] },
      { ...patient, extension: [{ url: url("archived-at"), valueString: "yesterday" }] },
      { ...patient, extension: [{ url: url("time-off-reason"), valueCode: "sick" }] },
      { ...patient, extension: [{ url: url("record-change"), extension: [{ url: url("x") }] }] },
      { ...patient, identifier: [{ system: `${FHIR_BASE}/id/nickname`, value: "x" }] },
      { resourceType: "Task", status: "draft", intent: "order", code: codeable(SYSTEM.task, "x") },
    ];
    for (const record of wrong) {
      assert.throws(
        () => {
          checkVocabulary(record);
        },
        /medplum\/definitions/u,
        JSON.stringify(record),
      );
    }
    checkVocabulary({
      ...patient,
      extension: [{ url: url("archived-at"), valueInstant: AT }],
      identifier: [{ system: IDENTIFIER.legacy, value: "1" }],
    });
  });
});
