import type { FocusEvent } from "react";

/* A shared popover that follows keyboard focus along its triggers. The one
   focus reaches is pressed for the reader, so the popover opens or moves
   there at once and that trigger is its own: marked expanded, and where
   Tab and Escape come back to. A trigger with an action of its own on a
   press asks `pressing` first. */
export function createFocusPress() {
  let pressing = false;
  const press = (trigger: HTMLElement) => {
    if (trigger.getAttribute("aria-expanded") === "true") return;
    pressing = true;
    trigger.click();
    pressing = false;
  };
  return {
    press,
    pressing: () => pressing,
    onFocus: ({ currentTarget: trigger, relatedTarget }: FocusEvent<HTMLElement>) => {
      if (!trigger.matches(":focus-visible")) return;
      /* Back from the popover, which is still open here or was just closed.
         One the triggers themselves sit in is not it. */
      const from = relatedTarget instanceof Element ? relatedTarget.closest("[popover]") : null;
      if (from !== null && !from.contains(trigger)) return;
      press(trigger);
    },
  };
}
