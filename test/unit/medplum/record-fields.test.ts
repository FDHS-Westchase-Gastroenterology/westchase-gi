import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import { MedplumFailure } from "@/platform/medplum/failure";
import { isoOf } from "@/platform/medplum/fhir";
import { extensionUrl } from "@/platform/medplum/names";
import {
  code,
  fields,
  flag,
  group,
  groups,
  instant,
  native,
  orNone,
  orNull,
  text,
  version,
  whole,
} from "@/platform/medplum/record-fields";

const AT = "2026-03-04T05:06:07.000Z";
const step = fields({ kind: code("kind", z.enum(["made", "moved"])), at: instant("at") });
const record = fields({
  name: native(z.string()),
  alias: native(z.string().nullable()),
  version: version("record-version"),
  note: orNull(text("note", z.string())),
  at: orNull(instant("at")),
  held: flag("held"),
  last: orNone(group("last", step)),
  steps: groups("step", step),
});
const FULL = {
  name: "One",
  alias: "First",
  version: 2,
  note: "words",
  at: AT,
  held: true,
  last: { kind: "moved", at: AT },
  steps: [
    { kind: "made", at: AT },
    { kind: "moved", at: AT },
  ],
} as const;
const EMPTY = {
  name: "One",
  alias: null,
  version: 1,
  note: null,
  at: null,
  held: false,
  last: null,
  steps: [],
};

const read = (extension: ReturnType<typeof record.write>) =>
  whole(record.schema, { ...record.read({ extension }), name: "One", alias: null });

void test("a record reads back as it was written, and keeps what is not its own", () => {
  const foreign = { url: "https://example.test/foreign", valueString: "stays" };
  assert.deepEqual(
    whole(record.schema, {
      ...record.read({ extension: record.write(FULL) }),
      name: "One",
      alias: "First",
    }),
    FULL,
  );
  assert.deepEqual(read(record.write(EMPTY)), EMPTY);
  // What is missing leaves nothing behind, and what the last version said goes.
  const rewritten = record.write(EMPTY, { extension: [foreign, ...record.write(FULL)] });
  assert.deepEqual(rewritten, [foreign, { url: extensionUrl("record-version"), valueInteger: 1 }]);
});

void test("a record that does not make sense is an incident, unless the fact may be passed over", () => {
  const broken = (name: string, value: object) =>
    record
      .write(FULL)
      .map((one) => (one.url === extensionUrl(name) ? { url: one.url, ...value } : one));
  const incident = (error: unknown) =>
    error instanceof MedplumFailure && error.kind === "integrity";
  assert.throws(() => read(broken("record-version", { valueInteger: 0 })), incident);
  assert.throws(() => read(broken("step", { extension: [] })), incident);
  assert.throws(() => read([]), incident);
  // A corrupted instant is an integrity failure, never an uncaught RangeError — even when nullable.
  assert.equal(isoOf("not-a-date"), null);
  assert.throws(() => read(broken("at", { valueInstant: "not-a-date" })), incident);
  assert.equal(read(broken("last", { extension: [] })).last, null);
  assert.equal(
    read(
      broken("last", {
        extension: [
          { url: extensionUrl("kind"), valueCode: "moved" },
          { url: extensionUrl("at"), valueInstant: "not-a-date" },
        ],
      }),
    ).last,
    null,
  );
  // A nullable native fact that the reader forgets to supply cannot silently pass as null.
  assert.throws(
    () => whole(record.schema, { ...record.read({ extension: record.write(EMPTY) }), name: "One" }),
    incident,
  );
});
