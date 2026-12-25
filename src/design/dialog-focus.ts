/* Focus for the portal's native modal <dialog>s: where it lands on open, and Tab staying inside. */

/* `showModal()` runs the dialog's focusing steps, and they land on the first focusable control,
   which is Close. React's `autoFocus` never reaches the DOM and fires before the dialog is open,
   so the control a dialog opens on carries `data-initial-focus` and is focused here, in the same
   task. */
export function showModalWithInitialFocus(
  dialog: Readonly<Pick<HTMLDialogElement, "showModal" | "querySelector">>,
) {
  dialog.showModal();
  dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
}

const CONTROLS =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

type FocusStop = Pick<HTMLElement, "focus" | "tabIndex" | "getClientRects">;

interface DialogTabEvent {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly defaultPrevented: boolean;
  readonly preventDefault: () => void;
  readonly currentTarget: {
    readonly ownerDocument: { readonly activeElement: unknown };
    readonly querySelectorAll: (selectors: string) => Iterable<FocusStop>;
  };
}

/**
 * A dialog's `onKeyDown`: Tab on the last control goes to the first, and Shift+Tab on the first
 * goes to the last. Only controls Tab can reach count, so one that is hidden or takes focus by
 * arrow key is never an end. `alsoStopsAt` adds a selector for a dialog with other focus stops.
 */
export function keepTabInDialog(event: DialogTabEvent, alsoStopsAt?: string) {
  if (event.key !== "Tab" || event.defaultPrevented) return;
  const dialog = event.currentTarget;
  const stops = Array.from(
    dialog.querySelectorAll(alsoStopsAt === undefined ? CONTROLS : `${CONTROLS}, ${alsoStopsAt}`),
  ).filter((stop) => stop.tabIndex >= 0 && stop.getClientRects().length > 0);
  const from = event.shiftKey ? stops.at(0) : stops.at(-1);
  const to = event.shiftKey ? stops.at(-1) : stops.at(0);
  if (to === undefined || dialog.ownerDocument.activeElement !== from) return;
  event.preventDefault();
  to.focus();
}
