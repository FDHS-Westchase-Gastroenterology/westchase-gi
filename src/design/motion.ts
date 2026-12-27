/* The motion registry for the one move CSS doesn't make: the drawer the ui-sdk
   drives by spring. The `--motion-*` tokens in src/app/globals.css own the
   curves and durations; what is here are the same beats, so a surface keeps
   its character whichever engine moves it. */

/** The menu drawer's slide, as the springs the ui-sdk Drawer runs on: in
    over --motion-sheet-duration, out over --motion-base-duration, settling
    without overshoot. */
export const sheetArrive = { response: 0.42, dampingRatio: 1 };
export const sheetLeave = { response: 0.24, dampingRatio: 1 };
/** A drawer the keyboard moved: there, or gone, by the next frame. */
export const sheetAtOnce = { response: 0.0001, dampingRatio: 1 };
