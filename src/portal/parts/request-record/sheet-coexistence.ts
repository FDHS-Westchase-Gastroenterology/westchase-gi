import type { ChangeDetails, PopoverOpenChangeReason } from "@/design/ui/controllers";

/* The surfaces that share the screen, and the rules for dismissing each.
   The full-record sheet is the record's inspector — undimmed and
   non-modal — and the record card is its companion, a popover beside its
   row: staff work the phone with
   both in view, so a press or a focus move into the sheet is work on this
   same record, not a dismissal of the card. Escape
   closes the surface holding keyboard focus; with focus in neither, it
   closes the sheet, the companion without a draft. Dismissing the card
   is never the side effect of a key pressed elsewhere. */

/** The sheet. */
const SHEET = '[data-slot="drawer-content"].wgi-sheet';
/** The commands along the foot of a Schedule record's sheet, which the card
    opened from them stands beside. */
export const SHEET_FOOT = ".wgi-sheet-foot";
/** The record card. */
const CARD = '[data-slot="popover-content"].wgi-record-card';
/** The button inside the open card that toggles the sheet; focus returns
    to it when the sheet closes while the card is still up. `data-open`
    leaves out a card on its way out, when another row's took over. */
export const CARD_BUTTON = `${CARD}[data-open] .wgi-record-full`;

/** The first-sign-in tour's tip (tour-runner.tsx, issue #358), which points
    at the card while it is open: Next, Skip and its own Escape are the
    tour's, never a dismissal of the card it is explaining. */
const TOUR_TIP = "[data-tour-tip]";

/** True when the element holding focus sits inside `selector`. */
function focusWithin(selector: string): boolean {
  const active = document.activeElement;
  return active !== null && active.closest(selector) !== null;
}

/** Where a press or a focus move is never a dismissal of the card: the
    sheet, where it is work on this record; the save toast (ui/toaster.tsx),
    part of the save it reports, so Try again and its close button keep the
    card open; and the tour's tip. */
const CARD_COMPANIONS = `${SHEET}, [data-slot="toast"], ${TOUR_TIP}`;

/** True when the card declines a close: the press, the focus move, or the
    Escape belongs to a surface the card shares the screen with. A press on
    the open row is the row's own toggle, whose click closes the card; the
    press closing it first would have the click reopen it. */
export function cardStaysOpen(
  { reason, event }: ChangeDetails<PopoverOpenChangeReason>,
  row: HTMLElement | null,
): boolean {
  /* Both carry the element that was pressed, or that focus moved to. */
  if (reason === "outside-press" || reason === "focus-out") {
    const target = event?.target;
    return (
      target instanceof Element &&
      ((reason === "outside-press" && row?.contains(target) === true) ||
        target.closest(CARD_COMPANIONS) !== null)
    );
  }
  if (reason === "escape-key") {
    /* Focus inside the card makes the key the card's own. Heard any other
       way, it belongs to the sheet while one is mounted, open or on its
       way out. */
    if (focusWithin(TOUR_TIP)) return true;
    return !focusWithin(CARD) && document.querySelector(SHEET) !== null;
  }
  return false;
}

/** True when the Escape the card declined found focus in neither surface.
    The card, opened over the page, is the only one that hears that key, so
    its row passes it on; an Escape inside the sheet reaches the sheet. */
export function escapeIsForSheet({ reason }: ChangeDetails<PopoverOpenChangeReason>): boolean {
  return reason === "escape-key" && !focusWithin(`${SHEET}, ${CARD}, ${TOUR_TIP}`);
}
