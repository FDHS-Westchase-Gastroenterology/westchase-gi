import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { databaseTarget } from "../../db/target";

const PREVIEW_REF = "b".repeat(20);
const PRODUCTION_REF = "p".repeat(20);

const pooled = (ref: string) =>
  `postgres://postgres.${ref}:fictional@db.example.pooler.supabase.com:6543/postgres`;

const preview = {
  POSTGRES_URL: pooled(PREVIEW_REF),
  NEXT_PUBLIC_SUPABASE_URL: `https://${PREVIEW_REF}.supabase.co`,
  SUPABASE_BRANCH_PROJECT_REF: PREVIEW_REF,
  PLAYWRIGHT_ALLOWED_SUPABASE_PROJECT_REF: PREVIEW_REF,
  SUPABASE_PREVIEW_BRANCH: "1",
  SUPABASE_PROJECT_REF_PROD: PRODUCTION_REF,
  SUPABASE_URL_PROD: `https://${PRODUCTION_REF}.supabase.co`,
};

void describe("the database test:db may read", () => {
  void it("accepts the allowlisted Preview Branch and a loopback cluster", () => {
    assert.deepEqual(databaseTarget(preview), {
      postgresUrl: preview.POSTGRES_URL,
      loopback: false,
    });
    const local = "postgres://postgres@127.0.0.1:5432/postgres";
    assert.deepEqual(databaseTarget({ POSTGRES_URL: local }), {
      postgresUrl: local,
      loopback: true,
    });
  });

  void it("fails without POSTGRES_URL instead of skipping", () => {
    assert.throws(() => databaseTarget({ ...preview, POSTGRES_URL: " " }), /needs POSTGRES_URL/u);
  });

  void it("refuses Production, however it is named", () => {
    assert.throws(
      () => databaseTarget({ ...preview, POSTGRES_URL: pooled(PRODUCTION_REF) }),
      /does not name the allowlisted Preview Branch/u,
    );
    assert.throws(
      () =>
        databaseTarget({
          ...preview,
          POSTGRES_URL: pooled(PRODUCTION_REF),
          NEXT_PUBLIC_SUPABASE_URL: preview.SUPABASE_URL_PROD,
          SUPABASE_BRANCH_PROJECT_REF: PRODUCTION_REF,
          PLAYWRIGHT_ALLOWED_SUPABASE_PROJECT_REF: PRODUCTION_REF,
        }),
      /Production project rejected/u,
    );
  });

  void it("refuses a hosted database without the Preview Branch marker", () => {
    assert.throws(
      () => databaseTarget({ ...preview, SUPABASE_PREVIEW_BRANCH: undefined }),
      /Preview Branches/u,
    );
    assert.throws(() => databaseTarget({ POSTGRES_URL: preview.POSTGRES_URL }), /safety check/u);
  });
});
