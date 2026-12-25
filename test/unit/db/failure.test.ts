import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DrizzleQueryError } from "drizzle-orm";

import { DatabaseFailure, databaseError, scrubbed } from "@/platform/database/failure";
import { requestError } from "@/platform/database/postgrest";

void describe("scrubbed", () => {
  void it("passes an error that did not come from the database through unchanged", () => {
    const refused = new Error("connect ECONNREFUSED 127.0.0.1:1");
    assert.equal(scrubbed(refused), refused);
  });

  void it("drops a Drizzle query error's statement and parameters", () => {
    const failure = scrubbed(
      new DrizzleQueryError("insert into t (v) values ($1)", ["ZZSENTINEL-drizzle"]),
    );
    assert.ok(failure instanceof DatabaseFailure);
    assert.equal(failure.message, "Database request failed");
    assert.equal(failure.cause, undefined);
    assert.doesNotMatch(JSON.stringify(failure), /ZZSENTINEL/u);
  });
});

void describe("databaseError", () => {
  void it("treats an error without a SQLSTATE as a failed request", () => {
    const failure = new Error("connect ECONNREFUSED 127.0.0.1:1");
    assert.deepEqual(databaseError(failure), requestError(failure));
  });
});
