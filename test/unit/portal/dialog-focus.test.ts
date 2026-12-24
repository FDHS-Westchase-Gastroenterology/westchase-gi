import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  keepTabInDialog,
  showModalWithInitialFocus,
} from "@/app/admin/(portal)/_shared/dialogs/dialog-focus";

interface Stop {
  readonly name: string;
  readonly tabIndex: number;
  readonly getClientRects: () => DOMRectList;
  readonly focus: () => void;
}

/** A dialog of named controls, `active` holding focus, and one key press on it. */
function press(
  controls: readonly (readonly [name: string, tabIndex?: number, visible?: boolean])[],
  active: string,
  { key = "Tab", shiftKey = false, defaultPrevented = false, alsoStopsAt = "" } = {},
) {
  let focused = active;
  let prevented = false;
  let selector = "";
  const stops: Stop[] = controls.map(([name, tabIndex = 0, visible = true]) => ({
    name,
    tabIndex,
    // A DOMRectList has no constructor; the trap only counts the boxes.
    getClientRects: () => Object.assign([], { length: visible ? 1 : 0, item: () => null }),
    focus: () => {
      focused = name;
    },
  }));
  const event = {
    key,
    shiftKey,
    defaultPrevented,
    preventDefault: () => {
      prevented = true;
    },
    currentTarget: {
      ownerDocument: { activeElement: stops.find((stop) => stop.name === active) ?? null },
      querySelectorAll: (selectors: string) => {
        selector = selectors;
        return stops;
      },
    },
  };
  keepTabInDialog(event, alsoStopsAt === "" ? undefined : alsoStopsAt);
  return { focused, prevented, selector };
}

const THREE = [["close"], ["field"], ["save"]] as const;

void describe("keepTabInDialog", () => {
  void it("wraps Tab from the last control and Shift+Tab from the first", () => {
    const forward = press(THREE, "save");
    assert.deepEqual([forward.focused, forward.prevented], ["close", true]);
    const back = press(THREE, "close", { shiftKey: true });
    assert.deepEqual([back.focused, back.prevented], ["save", true]);
  });

  void it("leaves every other press to the browser", () => {
    const untouched = [
      press(THREE, "field"),
      press(THREE, "close"),
      press(THREE, "save", { shiftKey: true }),
      press(THREE, "save", { key: "Enter" }),
      press(THREE, "save", { defaultPrevented: true }),
      press([], "save"),
    ];
    assert.ok(untouched.every(({ prevented }) => !prevented));
  });

  void it("holds focus on the only control", () => {
    const only = press([["done"]], "done");
    assert.deepEqual([only.focused, only.prevented], ["done", true]);
  });

  void it("does not count a control Tab cannot reach as an end", () => {
    const controls = [["roving", -1], ["first"], ["last"], ["hidden", 0, false]] as const;
    assert.equal(press(controls, "last").focused, "first");
    assert.equal(press(controls, "first", { shiftKey: true }).focused, "last");
  });

  void it("adds a dialog's own focus stops to the shared ones", () => {
    const shared = press(THREE, "field").selector;
    assert.equal(
      press(THREE, "field", { alsoStopsAt: "[tabindex]" }).selector,
      `${shared}, [tabindex]`,
    );
  });
});

void describe("showModalWithInitialFocus", () => {
  void it("opens the dialog, then focuses its marked control", () => {
    const steps: string[] = [];
    const marked = { focus: () => steps.push("focus") };
    const dialog = {
      showModal: () => steps.push("open"),
      querySelector: (selector: string) => {
        assert.equal(selector, "[data-initial-focus]");
        return marked;
      },
    };
    showModalWithInitialFocus(dialog);
    assert.deepEqual(steps, ["open", "focus"]);
  });
});
