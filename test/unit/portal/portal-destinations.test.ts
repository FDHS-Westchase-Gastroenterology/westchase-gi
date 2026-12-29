import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isRouteActive,
  MORE_ITEMS,
  NAV_ITEMS,
  SETTINGS_PANES,
} from "@/portal/parts/shell/navigation/destinations";
import { dayHref, rescheduleHref, weekHref } from "@/portal/parts/shell/schedule-links";

const hrefs = (items: readonly { readonly href: string }[]) => items.map(({ href }) => href);

void describe("the portal's destinations", () => {
  void it("reaches every destination from a phone: the bar and More hold the column's list", () => {
    const column = [...hrefs(NAV_ITEMS.primary), ...hrefs(NAV_ITEMS.utility)];
    const phone = [...hrefs(NAV_ITEMS.bar), ...hrefs(MORE_ITEMS)];
    assert.deepEqual(phone.toSorted(), column.toSorted());
    assert.equal(new Set(phone).size, phone.length, "a destination is listed twice on a phone");
  });

  void it("leaves the bar room for More", () => {
    assert.equal(NAV_ITEMS.bar.length, 3);
  });

  void it("names each destination once", () => {
    const all = [...NAV_ITEMS.primary, ...NAV_ITEMS.utility];
    assert.equal(new Set(all.map(({ label }) => label)).size, all.length);
    assert.equal(new Set(hrefs(all)).size, all.length);
  });

  void it("keeps every Settings pane under Settings", () => {
    for (const pane of SETTINGS_PANES) {
      assert.ok(isRouteActive(pane.href, "/admin/settings"), pane.href);
      assert.ok(!isRouteActive("/admin/settings", pane.href), pane.href);
    }
  });
});

void describe("which destination a page belongs to", () => {
  void it("lights Home for Home alone", () => {
    assert.ok(isRouteActive("/admin", "/admin"));
    assert.ok(!isRouteActive("/admin/schedule", "/admin"));
    assert.ok(!isRouteActive("/admin/requests/print", "/admin"));
  });

  void it("lights a destination for the pages under it", () => {
    assert.ok(isRouteActive("/admin/settings/staff", "/admin/settings"));
    assert.ok(isRouteActive("/admin/schedule", "/admin/schedule"));
  });

  void it("does not light a destination for a page that only starts with its name", () => {
    assert.ok(!isRouteActive("/admin/schedule-archive", "/admin/schedule"));
    assert.ok(!isRouteActive("/admin/helpdesk", "/admin/help"));
  });
});

void describe("links into the Schedule", () => {
  void it("opens a day, or today", () => {
    assert.equal(dayHref(null), "/admin/schedule?view=day");
    assert.equal(dayHref("2027-01-04"), "/admin/schedule?view=day&date=2027-01-04");
  });

  void it("opens a week for one provider or several", () => {
    assert.equal(weekHref(null, []), "/admin/schedule?view=week");
    assert.equal(
      weekHref("2027-01-03", ["a"]),
      "/admin/schedule?view=week&week=2027-01-03&provider=a",
    );
    assert.equal(
      weekHref("2027-01-03", ["a", "b"]),
      "/admin/schedule?view=week&week=2027-01-03&providers=a,b",
    );
  });

  void it("lands a visit that needs a new time on its day, with the visit named", () => {
    assert.equal(
      rescheduleHref("2027-01-04", "visit 7/a"),
      "/admin/schedule?view=day&date=2027-01-04&reschedule=visit%207%2Fa",
    );
  });
});
