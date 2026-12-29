import { cn } from "cn";
import type { ClassValue } from "cn";
import { createElement } from "react";
import type { ComponentProps, JSX, ReactNode } from "react";

/** Shared height-reveal motion for `CollapsiblePanel` and `AccordionPanel`. */
export const DISCLOSURE_PANEL_MOTION = [
  "overflow-hidden transition-[height]",
  "duration-(--motion-base-duration) ease-(--motion-standard)",
  "data-starting-style:h-0 data-ending-style:h-0",
  "data-ending-style:duration-(--motion-fast-duration)",
];

/** The two kinds of part that add nothing but paint. A part that sets a
   default, holds state or draws something inside itself is written out. */

export type StateClass = (state: never) => string | undefined;

const isStateClass = (value: ClassValue | StateClass | undefined): value is StateClass =>
  typeof value === "function";

export function mergeClass<ClassName extends ClassValue | StateClass | undefined>(
  classes: ClassValue,
  className: ClassName,
): ClassName;
export function mergeClass(
  classes: ClassValue,
  className: ClassValue | StateClass | undefined,
): string | ((state: never) => string) {
  return isStateClass(className)
    ? (state: never) => cn(classes, className(state))
    : cn(classes, className);
}

const pascal = (slot: string) =>
  slot.replace(/(?:^|-)([a-z])/gu, (_, letter: string) => letter.toUpperCase());

export function displayNameOf(fn: object, fallback: string): string {
  const descriptor = Object.getOwnPropertyDescriptor(fn, "displayName");
  if (typeof descriptor?.value === "string") return descriptor.value;
  const name = Object.getOwnPropertyDescriptor(fn, "name");
  return typeof name?.value === "string" && name.value !== "" ? name.value : fallback;
}

/** `Part` in `classes`, with the caller's own `className` merged over them. */
export function classed<Props extends { className?: ClassValue | StateClass }>(
  Part: (props: Props) => ReactNode,
  classes: ClassValue,
) {
  function Classed(props: Props) {
    return createElement(Part, { ...props, className: mergeClass(classes, props.className) });
  }
  Object.defineProperty(Classed, "displayName", { value: displayNameOf(Part, "Classed") });
  return Classed;
}

/** The same for a plain element, which its `data-slot` names. */
export function classedTag<Tag extends keyof JSX.IntrinsicElements>(
  tag: Tag,
  slot: string,
  classes: ClassValue,
  attrs?: Readonly<Record<string, string>>,
) {
  function ClassedTag(props: ComponentProps<Tag>) {
    return createElement(tag, {
      "data-slot": slot,
      ...attrs,
      ...props,
      className: cn(classes, props.className),
    });
  }
  Object.defineProperty(ClassedTag, "displayName", { value: pascal(slot) });
  return ClassedTag;
}
