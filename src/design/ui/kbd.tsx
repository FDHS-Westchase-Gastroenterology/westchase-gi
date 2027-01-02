import { classedTag } from "./classed";

/*
 * A keycap: one key a person can press, shown where the Schedule names its
 * shortcuts (issue #351: the Day view's hint strip and the shortcuts list).
 * A raised key: white on a line-2 edge with a 1px bottom lip, 4px corners,
 * 11px bold Lato (over the browser's monospace for kbd) in ink, at least
 * 22px square.
 * KbdGroup sets keys pressed together or in turn 4px apart. A keycap never
 * takes the pointer, so one inside a button leaves the press to the button.
 */

const Kbd = classedTag("kbd", "kbd", [
  "pointer-events-none inline-grid h-[22px] min-w-[22px] place-items-center px-[5px] select-none",
  "rounded-[4px] border border-slate-300 bg-white shadow-[0_1px_0_var(--color-slate-300)]",
  "font-sans text-[0.6875rem] leading-none font-bold text-ink",
]);

const KbdGroup = classedTag("kbd", "kbd-group", "inline-flex gap-1 font-sans");

export { Kbd, KbdGroup };
