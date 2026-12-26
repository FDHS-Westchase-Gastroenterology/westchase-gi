import type { Dialog as SheetPrimitive } from "@base-ui/react/dialog";

import type { ChangeDetails, PopoverOpenChangeReason } from "@/design/ui/controllers";

type SheetChangeDetails = SheetPrimitive.Root.ChangeEventDetails;

/* The surfaces that share the screen, and the rules for dismissing each.
   The full-record sheet is the record's inspector — undimmed and
   non-modal — and the record card is its companion, a popover beside its
   row: staff work the phone with
   both in view, so a press or a focus move into the sheet is work on this
   same record, not a dismissal of the card. Escape
   closes the surface holding keyboard focus; with focus in neither, it
   closes the sheet, the companion without a draft. Dismissing the card
   is never the side effect of a key pressed elsewhere. */

/** The sheet's popup. */
export const SHEET = '[data-slot="sheet-content"]';
/** The commands along the foot of a Schedule record's sheet, which the card
    opened from them stands beside. */
export const SHEET_FOOT = ".wgi-sheet-foot";
/** The record card's popup. */
export const CARD = '[data-slot="popover-content"].wgi-record-card';
/** The card that is open: `data-open` keeps a card on its way out — another
    row's card took over — from being measured or focused. */
export const OPEN_CARD = `${CARD}[data-open]`;
/** The button inside the open card that toggles the sheet; focus returns
    to it when the sheet closes while the card is still up. */
export const CARD_BUTTON = `${OPEN_CARD} .wgi-record-full`;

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
const CARD_COMPANIONS = `${SHEET}, [data-sonner-toaster], ${TOUR_TIP}`;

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

/** The history's row popover (full-record-history.tsx). */
export const HISTORY_POPOVER = ".wgi-history-popover";

/** True when the sheet declines an Escape: a history popover is up, open
    or on its way out, and the key is its. Both listen on the document, so
    without this one press would close the popover and the sheet under it;
    the popover goes first and the sheet takes the next Escape. */
export function sheetStaysOpen(details: SheetChangeDetails): boolean {
  return details.reason === "escape-key" && document.querySelector(HISTORY_POPOVER) !== null;
}

/* A close is keyboard-initiated on Escape, or when the close button was
   pressed with Enter or Space (a click with no pointer behind it). */
export function closedByKeyboard(details: SheetChangeDetails): boolean {
  if (details.reason === "escape-key") return true;
  if (details.reason !== "close-press") return false;
  const { event } = details;
  return event instanceof KeyboardEvent || (event instanceof MouseEvent && event.detail === 0);
}
