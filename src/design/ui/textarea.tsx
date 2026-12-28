import { Textarea as TextareaPrimitive } from "@ui-sdk/react/textarea";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk Textarea in the same committed field recipe as Input (white
 * paper, 1.5px line-2 border, brand radius-sm, teal focus), with
 * content-following sizing.
 */
const textareaClasses = [
  // Geometry: full width, content-following height
  "field-sizing-content flex min-h-16 w-full",
  // Paper: white, 1.5px line-2 hairline, brand radius-sm
  "rounded-sm border-[1.5px] border-line-2 bg-white px-4 py-3",
  // Ink: committed type, muted placeholder, no native outline
  "text-base text-ink outline-none placeholder:text-muted-ink",
  // Focus: teal, the finger tracking a line
  "focus-visible:border-teal-ink focus-visible:ring-3 focus-visible:ring-teal/25",
  // Read-only: the draft is held while it saves; quiet paper, no text cursor
  "read-only:cursor-default read-only:bg-slate-50",
  // Disabled state
  "disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50",
  // Invalid state
  "aria-invalid:border-coral-600 aria-invalid:ring-3 aria-invalid:ring-coral-100",
  // The authored field physics: border and focus ring fade at 200ms.
  "transition-[border-color,box-shadow] duration-200 ease-[ease]",
];

function Textarea({ className, ...props }: ComponentProps<typeof TextareaPrimitive>) {
  return <TextareaPrimitive className={cn(textareaClasses, className)} {...props} />;
}

export { Textarea };
