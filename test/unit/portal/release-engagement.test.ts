import assert from "node:assert/strict";
import { it } from "node:test";

import { parsePortalReleaseEngagementRows } from "@/domains/releases/server/release-engagement-model";

const OPENED = "2026-08-06T12:00:00+00:00";
const VIEWED = "2026-08-06T13:00:00+00:00";
const profile = { display_name: " Ann Lee ", email: "ann@mock.com", active: true };
const row = {
  staff_user_id: "11111111-1111-4111-8111-111111111111",
  first_opened_at: OPENED,
  last_viewed_at: VIEWED,
  view_count: 2,
  acknowledged_at: null,
  hidden_at: null,
  guide_opened_at: OPENED,
  last_guide_opened_at: VIEWED,
  guide_open_count: 1,
  last_dismissed_at: null,
  dismiss_count: 0,
  profile,
};

void it("reads the staff member into the row", () => {
  const read = parsePortalReleaseEngagementRows([row]);
  assert.equal(read.status, "available");
  assert.partialDeepStrictEqual(read.rows, [
    { displayName: "Ann Lee", active: true, viewCount: 2 },
  ]);
});

void it("answers unavailable when one row cannot be right", () => {
  for (const wrong of [
    { staff_user_id: "00000000-0000-0000-0000-000000000000" },
    { profile: { ...profile, display_name: " " } },
    { hidden_at: "someday" },
    { last_viewed_at: "2026-08-06T11:00:00+00:00" },
    { guide_open_count: 0 },
    { last_guide_opened_at: null },
    { dismiss_count: 1 },
  ]) {
    const read = parsePortalReleaseEngagementRows([row, { ...row, ...wrong }]);
    assert.deepEqual(read, { status: "unavailable" }, JSON.stringify(wrong));
  }
});
