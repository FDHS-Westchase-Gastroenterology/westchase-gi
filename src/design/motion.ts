/* The motion registry for the few moves CSS doesn't make: an animation a
   script starts, a class that waits its beat, and the drawer the ui-sdk
   drives by spring. The `--motion-*` tokens in src/app/globals.css own the
   curves and durations; what is here are the same beats, so a surface keeps
   its character whichever engine moves it. */

interface Transition {
  /** Seconds. */
  readonly duration: number;
  readonly ease: readonly [number, number, number, number];
}

/** --motion-standard. */
const standard = [0.32, 0.72, 0, 1] as const;

/** --motion-fast-duration: the staff home's feedback. */
export const fast: Transition = { duration: 0.14, ease: standard };
/** --motion-base-duration: a surface moving. */
export const base: Transition = { duration: 0.24, ease: standard };

/** The record sheet's slide, as the springs the ui-sdk Drawer runs on: in
    over --motion-sheet-duration, out over --motion-base-duration, settling
    without overshoot. */
export const sheetArrive = { response: 0.42, dampingRatio: 1 };
export const sheetLeave = { response: 0.24, dampingRatio: 1 };
/** A drawer the keyboard moved: there, or gone, by the next frame. */
export const sheetAtOnce = { response: 0.0001, dampingRatio: 1 };
