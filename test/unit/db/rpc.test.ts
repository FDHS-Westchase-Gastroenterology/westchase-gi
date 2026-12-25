import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { rpcStatement } from "@/platform/database/rpc";

void describe("rpcStatement", () => {
  void it("passes the arguments sent, by name, through a typed record of the JSON body", () => {
    assert.equal(
      rpcStatement("portal_read_activity", ["p_limit", "p_categories", "p_actor_id"]),
      'select to_json(public."portal_read_activity"(' +
        '"p_actor_id" := _."p_actor_id", "p_categories" := _."p_categories", "p_limit" := _."p_limit"' +
        "))::text as data from json_to_record($1::text::json) as _(" +
        '"p_actor_id" uuid, "p_categories" text[], "p_limit" integer)',
    );
  });

  void it("calls a function with no arguments without a body", () => {
    assert.equal(
      rpcStatement("portal_booking_interval", []),
      'select to_json(public."portal_booking_interval"())::text as data',
    );
  });

  void it("refuses an argument the function does not declare", () => {
    assert.throws(
      () => rpcStatement("portal_name_key", ["p_name", "p_extra"]),
      /portal_name_key has no argument p_extra/u,
    );
  });
});
