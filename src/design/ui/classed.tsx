import { cn } from "cn";
import type { ClassValue } from "cn";
import { createElement } from "react";
import type { ComponentProps, JSX, ReactNode } from "react";

/* The two kinds of part that add nothing but paint. A part that sets a
   default, holds state or draws something inside itself is written out. */

/** `Part` in `classes`, with the caller's own `className` merged over them. */
export function classed<Props extends { className?: ClassValue }>(
  Part: (props: Props) => ReactNode,
  classes: ClassValue,
) {
  return function Classed(props: Props) {
    return <Part {...props} className={cn(classes, props.className)} />;
  };
}

/** The same for a plain element, which its `data-slot` names. */
export function classedTag<Tag extends keyof JSX.IntrinsicElements>(
  tag: Tag,
  slot: string,
  classes: ClassValue,
) {
  return function ClassedTag(props: ComponentProps<Tag>) {
    return createElement(tag, {
      "data-slot": slot,
      ...props,
      className: cn(classes, props.className),
    });
  };
}
