import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import {
  ADMINISTRATORS,
  connectAs,
  OPERATOR_IDENTITIES,
  SERVICE_IDENTITIES,
  tokenFor,
  WORKER_IDENTITIES,
} from "@/platform/medplum/clients";
import type { Identity } from "@/platform/medplum/clients";
import {
  codeable,
  extInteger,
  extCode,
  extInstant,
  extReference,
  extString,
  recordCode,
  refTo,
} from "@/platform/medplum/fhir";
import type {
  Appointment,
  AuditEvent,
  Basic,
  DocumentReference,
  Patient,
  PractitionerRole,
  Resource,
  Slot,
  Stored,
  Task,
} from "@/platform/medplum/fhir";
import { FHIR_BASE, IDENTIFIER, PRACTICE, RECORD, SYSTEM } from "@/platform/medplum/names";
import { readRevision } from "@/platform/medplum/revision";
import { FhirReader } from "@/platform/medplum/search";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum } from "../../support/medplum";

/* What each identity must not be able to do, tried directly at the server's own API and not
   through the portal. Whoever holds one of these credentials has nothing else to stop them. */

const AT = "2027-01-04T14:00:00.000Z";
const LATER = "2027-01-04T15:00:00.000Z";

let medplum: TestMedplum;
let memberId: string;

beforeEach(async () => {
  medplum = await startMedplum();
  memberId = (await medplum.staff()).id;
});

interface Call {
  readonly method: "DELETE" | "GET" | "POST" | "PUT";
  readonly path: string;
  readonly body?: Resource;
  readonly headers?: Readonly<Record<string, string>>;
}

async function call(token: string, { method, path, body, headers }: Call): Promise<number> {
  const response = await fetch(new URL(`fhir/R4/${path}`, process.env.MEDPLUM_BASE_URL), {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/fhir+json",
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  await response.body?.cancel();
  return response.status;
}

const searching = async (token: string, type: string) =>
  call(token, { method: "GET", path: `${type}?_count=1` });
const creating = async (token: string, body: Resource) =>
  call(token, { method: "POST", path: body.resourceType, body });
const replacing = async (token: string, body: Stored<Resource>) =>
  call(token, { method: "PUT", path: `${body.resourceType}/${body.id}`, body });
const deleting = async (token: string, { resourceType, id }: Stored<Resource>) =>
  call(token, { method: "DELETE", path: `${resourceType}/${id}` });

const isDenied = (status: number, what: string) => {
  assert.ok(status === 403 || status === 404, `${what} was answered with ${status}`);
};

type Guarded = Appointment | Basic | DocumentReference | Patient | PractitionerRole | Slot | Task;

/** One valid record of each kind that only a guarded command may write. */
function guarded(): readonly Guarded[] {
  const actor = refTo("Practitioner", memberId);
  const patient = refTo("Patient", "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0001");
  return [
    {
      resourceType: "Task",
      status: "requested",
      intent: "order",
      authoredOn: AT,
      code: codeable(SYSTEM.task, "appointment-request"),
      businessStatus: codeable(SYSTEM.requestState, "new"),
      focus: refTo("QuestionnaireResponse", "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0001"),
      extension: [
        ...extInteger("request-version", 1),
        ...extReference("requester", "Person", "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0001"),
      ],
    },
    {
      resourceType: "Appointment",
      status: "booked",
      start: AT,
      end: LATER,
      participant: [{ actor: patient, status: "accepted" }],
    },
    {
      resourceType: "Slot",
      status: "busy",
      start: AT,
      end: LATER,
      schedule: refTo("Schedule", "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0001"),
    },
    { resourceType: "Patient", name: [{ text: "Maria Example" }] },
    {
      resourceType: "DocumentReference",
      status: "current",
      docStatus: "preliminary",
      type: codeable(SYSTEM.clinicalKind, "note"),
      subject: patient,
      content: [{ attachment: { contentType: "text/plain" } }],
      extension: [...extInteger("record-version", 1)],
    },
    {
      resourceType: "Basic",
      code: recordCode(RECORD.signer),
      subject: actor,
      author: actor,
    },
    {
      resourceType: "Basic",
      code: recordCode(RECORD.revision),
      identifier: [{ system: IDENTIFIER.practice, value: PRACTICE }],
    },
    {
      resourceType: "PractitionerRole",
      active: true,
      practitioner: actor,
      code: [codeable(SYSTEM.staffRole, "admin")],
    },
  ];
}

const accessEvent = (kind: "access" | "business"): AuditEvent => ({
  resourceType: "AuditEvent",
  type: { system: SYSTEM.audit, code: kind },
  subtype: [{ system: SYSTEM.action, code: "requests.list" }],
  recorded: AT,
  agent: [{ requestor: true, who: refTo("Practitioner", memberId) }, { requestor: false }],
  source: { observer: { display: "test" } },
  ...(kind === "access"
    ? {}
    : { entity: [{ role: { system: SYSTEM.audit, code: "receipt" }, name: "receipt" }] }),
});

const ALL: readonly Identity[] = [
  ...SERVICE_IDENTITIES,
  ...WORKER_IDENTITIES,
  ...OPERATOR_IDENTITIES,
];

void describe("somebody signed in to the portal", () => {
  for (const role of ["staff", "portal-administrator"] as const) {
    void it(`writes nothing past the portal as ${role}`, async () => {
      const token = await medplum.tokenAs(role);
      for (const body of guarded()) {
        // One attempt after the other, so that a success could not hide behind another's refusal.
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        assert.equal(await creating(token, body), 403, `${role} creates ${body.resourceType}`);
      }
      const [patient, role1] = await Promise.all([
        medplum.records.create({ resourceType: "Patient", name: [{ text: "Maria Example" }] }),
        medplum.records.all("PractitionerRole"),
      ]);
      for (const record of [patient, ...role1]) {
        // The same.
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        isDenied(await replacing(token, record), `replacing a ${record.resourceType}`);
        isDenied(await deleting(token, record), `deleting a ${record.resourceType}`);
      }
      assert.equal(await creating(token, accessEvent("access")), 403);
    });

    void it(`reaches no account, policy or native operation as ${role}`, async () => {
      const token = await medplum.tokenAs(role);
      const refused = [
        ...["ProjectMembership", "AccessPolicy", "User", "UserSecurityRequest"],
        ...["AsyncJob", "Subscription", "ClientApplication", "Bot"],
      ];
      const statuses = await Promise.all(refused.map(async (type) => searching(token, type)));
      assert.deepEqual(
        statuses,
        refused.map(() => 403),
      );
      const [booked, impersonated] = await Promise.all([
        call(token, {
          method: "POST",
          path: "Appointment/$book",
          body: { resourceType: "Parameters", parameter: [] },
        }),
        call(token, {
          method: "GET",
          path: "Patient?_count=1",
          headers: { "x-medplum-on-behalf-of": `Practitioner/${memberId}` },
        }),
      ]);
      for (const status of [booked, impersonated]) {
        assert.ok(status >= 400 && status < 500, String(status));
      }
    });

    void it(`takes nothing out in bulk as ${role}`, async () => {
      const headers = { authorization: `Bearer ${await medplum.tokenAs(role)}` };
      const started = await fetch(new URL("fhir/R4/$export", process.env.MEDPLUM_BASE_URL), {
        headers,
      });
      await started.body?.cancel();
      // The local server has no such operation at all.
      if (started.status >= 400 && started.status < 500) return;
      /* Medplum starts an export for anybody. The files belong to its own record of the job, which
         no role of the portal can read, so whoever started one never gets them. */
      assert.equal(started.status, 202);
      const job = await fetch(started.headers.get("content-location") ?? "", { headers });
      await job.body?.cancel();
      isDenied(job.status, "the export's files");
    });
  }

  void it("finds the practice's recipients only as an administrator", async () => {
    const organizations = async (role: "portal-administrator" | "staff") =>
      (await (await medplum.readerAs(role)).all("Organization", {})).matches;
    const organization = await medplum.records.all("Organization");
    const contact = [{ telecom: [{ system: "email" as const, value: "desk@mock.com" }] }];
    await medplum.records.update({ ...organization[0], contact });
    assert.equal((await organizations("staff"))[0].contact, undefined);
    assert.equal((await organizations("portal-administrator"))[0].contact?.length, 1);
  });
});

void describe("an identity of the server", () => {
  /** What each executor may create of the guarded records; the rest belongs to another domain. */
  const OWN: Partial<Record<Identity, readonly string[]>> = {
    requests: ["Task"],
    scheduling: ["Appointment", "Slot"],
    patients: ["Patient"],
    clinical: ["DocumentReference", "Basic clinical-signer"],
    members: ["PractitionerRole"],
    "intake-writer": ["Task"],
    // It fills an empty project with everything at once, and only while writes are held.
    importer: [
      "Task",
      "Appointment",
      "Slot",
      "Patient",
      "DocumentReference",
      "Basic clinical-signer",
      "PractitionerRole",
    ],
  };
  const nameOf = (body: Resource) =>
    body.resourceType === "Basic"
      ? `Basic ${body.code.coding?.at(0)?.code ?? ""}`
      : body.resourceType;

  void it("creates nothing that belongs to another domain, and never a second revision", async () => {
    const outcomes = await Promise.all(
      ALL.map(async (identity) => {
        const token = await tokenFor(identity);
        const created = await Promise.all(
          guarded().map(async (body) => {
            const status = await creating(token, body);
            assert.ok(status === 201 || status === 403, `${identity} ${nameOf(body)}: ${status}`);
            return status === 201 ? [nameOf(body)] : [];
          }),
        );
        return [identity, created.flat()] as const;
      }),
    );
    assert.deepEqual(
      Object.fromEntries(outcomes),
      Object.fromEntries(ALL.map((identity) => [identity, OWN[identity] ?? []])),
    );
  });

  void it("cannot change or remove what is on record", async () => {
    const event = await medplum.records.create(accessEvent("business"));
    const receipt: Stored<Basic> = await medplum.records.create({
      resourceType: "Basic",
      code: recordCode(RECORD.receipt),
      identifier: [
        { system: IDENTIFIER.receipt, value: "test" },
        { system: IDENTIFIER.change, value: "test" },
      ],
      extension: [
        ...extString("intent-digest", "0"),
        ...extString("key-epoch", "0"),
        ...extCode("command-family", "test"),
        ...extString("answer", "{}"),
        ...extInstant("recorded", AT),
      ],
    });
    const [revision] = await medplum.records.all("Basic", {
      identifier: `${IDENTIFIER.practice}|${PRACTICE}`,
    });
    await Promise.all(
      ALL.map(async (identity) => {
        const token = await tokenFor(identity);
        isDenied(await replacing(token, { ...event, recorded: LATER }), `${identity}: evidence`);
        isDenied(await deleting(token, event), `${identity}: evidence`);
        isDenied(await replacing(token, { ...receipt, language: "en" }), `${identity}: receipts`);
        isDenied(await deleting(token, receipt), `${identity}: receipts`);
        isDenied(await deleting(token, revision), `${identity}: the revision`);
      }),
    );
  });

  void it("tells of a change in the former portal only as the importer", async () => {
    const former = { ...accessEvent("business"), extension: [...extString("legacy-id", memberId)] };
    // The former portal's events have no receipt here.
    const { entity: _entity, ...body } = former;
    const admitted = await Promise.all(
      ALL.map(async (identity) => {
        const status = await creating(await tokenFor(identity), body);
        assert.ok(status === 201 || status === 403, `${identity}: ${status}`);
        return status === 201 ? [identity] : [];
      }),
    );
    assert.deepEqual(admitted.flat(), ["importer"]);
  });

  void it("sees accounts and policies only as an administrator that never runs in the web process", async () => {
    const seen = await Promise.all(
      ALL.map(async (identity) => {
        const token = await tokenFor(identity);
        const statuses = await Promise.all([
          searching(token, "ProjectMembership"),
          searching(token, "AccessPolicy"),
        ]);
        return statuses.every((status) => status === 200) ? [identity] : [];
      }),
    );
    assert.deepEqual(seen.flat(), ["account-worker", "definitions-check"]);
    assert.ok(SERVICE_IDENTITIES.every((identity) => !ADMINISTRATORS.has(identity)));
  });

  void it("reads nothing with the public form's writer, the access writer or the mail job", async () => {
    const private_ = ["Patient", "Task", "Person", "QuestionnaireResponse", "Appointment"];
    const closed = {
      "intake-writer": [...private_, "Basic", "Organization", "AuditEvent", "Communication"],
      "intake-resolver": [...private_, "DocumentReference", "ChargeItem", "Practitioner"],
      "access-audit": [...private_, "Basic", "AuditEvent", "DocumentReference", "ChargeItem"],
      "delivery-job": [...private_, "DocumentReference", "ChargeItem", "AuditEvent"],
    } as const;
    for (const identity of [
      "intake-writer",
      "intake-resolver",
      "access-audit",
      "delivery-job",
    ] as const) {
      // One identity after the other.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const token = await tokenFor(identity);
      const statuses = await Promise.all(
        closed[identity].map(async (type) => searching(token, type)),
      );
      assert.deepEqual(new Set(statuses), new Set([403]), identity);
    }
    assert.equal(await creating(await tokenFor("access-audit"), accessEvent("access")), 201);
    assert.equal(await creating(await tokenFor("access-audit"), accessEvent("business")), 403);
  });

  void it("finds only the public form's own receipts with the resolver", async () => {
    const receipt = (author: Basic["author"], value: string): Basic => ({
      resourceType: "Basic",
      code: recordCode(RECORD.receipt),
      identifier: [{ system: IDENTIFIER.receipt, value }],
      author,
    });
    await medplum.records.create(receipt(undefined, "public"));
    await medplum.records.create(receipt(refTo("Practitioner", memberId), "staff"));
    const reader = new FhirReader(await connectAs("intake-resolver"));
    const { matches } = await reader.all("Basic", { code: `${SYSTEM.record}|${RECORD.receipt}` });
    assert.deepEqual(
      matches.map(({ identifier }) => identifier?.at(0)?.value),
      ["public"],
    );
  });

  void it("moves the revision on only as the operator deployed it, and not while writes are held", async () => {
    const reader = new FhirReader(await connectAs("requests"));
    const token = await tokenFor("requests");
    const revision = await readRevision(reader);
    const { extension = [] } = revision;
    const isDigest = ({ url }: { readonly url: string }) => url.endsWith("/definitions-digest");
    const other = extension.map((entry) =>
      isDigest(entry) ? { ...entry, valueString: "other" } : entry,
    );
    const bare = extension.filter((entry) => !isDigest(entry));
    assert.equal(await replacing(token, { ...revision, extension: other }), 403);
    assert.equal(await replacing(token, { ...revision, extension: bare }), 403);
    const renamed = [...(revision.identifier ?? []), { system: IDENTIFIER.change, value: "x" }];
    assert.equal(await replacing(token, { ...revision, identifier: renamed }), 403);
    const nonce = extString("nonce", "one");
    assert.equal(await replacing(token, { ...revision, extension: [...extension, ...nonce] }), 200);
    const [current] = await medplum.records.all("Basic", { _id: revision.id });
    const mark = extInstant("writes-held-at", AT);
    const held = await medplum.records.update({ ...current, extension: [...extension, ...mark] });
    assert.equal(await replacing(token, { ...held, extension }), 403, "nobody lifts a hold");
  });

  void it("changes a signed note in no other way than to mark it as an error", async () => {
    const patient = await medplum.records.create({
      resourceType: "Patient",
      name: [{ text: "Maria Example" }],
    });
    const note = await medplum.records.create({
      resourceType: "DocumentReference",
      status: "current",
      docStatus: "final",
      type: codeable(SYSTEM.clinicalKind, "note"),
      subject: refTo("Patient", patient.id),
      date: AT,
      author: [refTo("Practitioner", memberId)],
      authenticator: refTo("Practitioner", memberId),
      description: "Fictional note",
      content: [{ attachment: { contentType: "text/plain", data: "Zm9v" } }],
      extension: [...extInteger("record-version", 2), ...extInstant("signed-at", AT)],
    });
    const token = await tokenFor("clinical");
    const attachment = { contentType: "text/plain", data: "YmFy" };
    const extension = [...note.extension, ...extString("error-reason", "Wrong patient")];
    const marked = { ...note, docStatus: "entered-in-error" as const, extension };
    const wrong = [
      { ...note, content: [{ attachment }] },
      { ...note, docStatus: "preliminary" as const },
      { ...note, subject: refTo("Patient", "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0001") },
      { ...marked, authenticator: undefined },
    ];
    const statuses = await Promise.all(wrong.map(async (next) => replacing(token, next)));
    assert.deepEqual(new Set(statuses), new Set([403]));
    assert.equal(await replacing(token, marked), 200);
  });

  void it("is held to the practice's profiles", async () => {
    const token = await tokenFor("scheduling");
    const visit: Resource = {
      resourceType: "Appointment",
      status: "booked",
      start: LATER,
      end: AT,
      participant: [{ actor: refTo("Practitioner", memberId), status: "accepted" }],
    };
    assert.equal(await creating(token, visit), 400);
    assert.equal(await creating(token, { ...visit, start: AT, end: LATER }), 201);
    const [stored] = await medplum.records.all("Appointment");
    assert.deepEqual(stored.meta.profile, [`${FHIR_BASE}/StructureDefinition/visit`]);
  });
});

void describe("a token", () => {
  void it("opens no other project, and nothing once it is made up", async () => {
    const before = await medplum.tokenAs("staff");
    const later = await startMedplum();
    const patient = await later.records.create({
      resourceType: "Patient",
      name: [{ text: "Maria Example" }],
    });
    const status = await call(before, { method: "GET", path: `Patient/${patient.id}` });
    assert.ok([401, 404].includes(status), String(status));
    assert.equal(await searching("made-up", "Patient"), 401);
  });
});
