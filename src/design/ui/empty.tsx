import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { classedTag } from "./classed";

/*
 * An empty state: what a surface shows before it has anything to show,
 * and how that changes — the Schedule's day before the practice has a
 * provider (issue #351).
 *
 * The title is an `h2`, so the state is reachable by heading navigation. A
 * surface drawn to its own frame (the day's card) restates gap, padding and
 * type in its route CSS. No motion.
 */

const Empty = classedTag(
  "div",
  "empty",
  "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 rounded-xl border-dashed p-6 text-center text-balance",
);

const EmptyHeader = classedTag("div", "empty-header", "flex max-w-sm flex-col items-center gap-2");

const emptyMediaVariants = cva(
  "mb-2 flex shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        icon: "flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground [&_svg:not([class*='size-'])]:size-4",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function EmptyMedia({
  className,
  variant = "default",
  ...props
}: ComponentProps<"div"> & VariantProps<typeof emptyMediaVariants>) {
  return (
    <div
      data-slot="empty-icon"
      data-variant={variant}
      className={cn(emptyMediaVariants({ variant }), className)}
      {...props}
    />
  );
}

const EmptyTitle = classedTag(
  "h2",
  "empty-title",
  "font-heading text-sm font-medium tracking-tight",
);

const EmptyDescription = classedTag(
  "p",
  "empty-description",
  "text-sm/relaxed text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
);

const EmptyContent = classedTag(
  "div",
  "empty-content",
  "flex w-full max-w-sm min-w-0 flex-col items-center gap-2.5 text-sm text-balance",
);

export { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle };
