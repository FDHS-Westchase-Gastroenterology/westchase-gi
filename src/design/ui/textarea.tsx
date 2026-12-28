import { Textarea as TextareaPrimitive } from "@ui-sdk/react/textarea";

import { classed } from "./classed";
import { inputVariants } from "./input-variants";

/** The ui-sdk Textarea in the committed field recipe, with content-following sizing. */
export const Textarea = classed(TextareaPrimitive, [
  inputVariants(),
  "field-sizing-content flex min-h-16",
]);
