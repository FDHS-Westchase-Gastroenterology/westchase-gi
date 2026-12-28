import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { classed, classedTag } from "@/design/ui/classed";

interface FakeState {
  readonly open: boolean;
}

interface FakeProps {
  readonly open?: boolean;
  readonly className?: string | ((state: FakeState) => string | undefined);
}

void describe("design ui classed helpers", () => {
  void it("preserves displayName and merges string and state-function className callbacks", () => {
    function FakePart({ open = false, className }: FakeProps) {
      const resolved = typeof className === "function" ? className({ open }) : className;
      return createElement("div", { className: resolved });
    }
    FakePart.displayName = "FakePart";

    const Wrapped = classed(FakePart, "px-2 text-sm");
    assert.equal(Object.getOwnPropertyDescriptor(Wrapped, "displayName")?.value, "FakePart");

    assert.equal(
      renderToStaticMarkup(createElement(Wrapped, { className: "px-4 font-medium" })),
      '<div class="text-sm px-4 font-medium"></div>',
    );
    assert.equal(
      renderToStaticMarkup(
        createElement(Wrapped, {
          open: true,
          className: ({ open }) => (open ? "px-6" : undefined),
        }),
      ),
      '<div class="text-sm px-6"></div>',
    );
    assert.equal(
      renderToStaticMarkup(
        createElement(Wrapped, {
          open: false,
          className: ({ open }) => (open ? "px-6" : undefined),
        }),
      ),
      '<div class="px-2 text-sm"></div>',
    );
  });

  void it("builds displayName from data-slot and allows callers to merge className", () => {
    const Header = classedTag("div", "card-header", "px-2 text-sm");
    assert.equal(Object.getOwnPropertyDescriptor(Header, "displayName")?.value, "CardHeader");

    assert.equal(
      renderToStaticMarkup(createElement(Header, { className: "px-4" })),
      '<div data-slot="card-header" class="text-sm px-4"></div>',
    );
  });
});
