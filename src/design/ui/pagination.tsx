"use client";

import {
  PaginationNext as PaginationNextPrimitive,
  PaginationPrevious as PaginationPreviousPrimitive,
  Pagination as PaginationPrimitive,
} from "@ui-sdk/react/pagination";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { buttonVariants } from "./button-variants";

/*
 * The ui-sdk Pagination: the steps between the pages of a long list. With
 * `getHref` the steps are links, so paging works before scripts load; pass
 * the router's link to a step's `render`. The steps wear the button recipe.
 */
function Pagination({ className, ...props }: ComponentProps<typeof PaginationPrimitive>) {
  return <PaginationPrimitive className={cn("flex items-center gap-3", className)} {...props} />;
}

type StepVariants = Pick<VariantProps<typeof buttonVariants>, "variant" | "size">;

function PaginationPrevious({
  className,
  variant = "outline",
  size,
  ...props
}: ComponentProps<typeof PaginationPreviousPrimitive> & StepVariants) {
  return (
    <PaginationPreviousPrimitive
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

function PaginationNext({
  className,
  variant = "outline",
  size,
  ...props
}: ComponentProps<typeof PaginationNextPrimitive> & StepVariants) {
  return (
    <PaginationNextPrimitive
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Pagination, PaginationNext, PaginationPrevious };
