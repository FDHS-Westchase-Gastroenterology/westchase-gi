"use client";

import {
  PaginationNext as PaginationNextPrimitive,
  PaginationPrevious as PaginationPreviousPrimitive,
  Pagination as PaginationPrimitive,
} from "@ui-sdk/react/pagination";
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

function PaginationPrevious({
  className,
  ...props
}: ComponentProps<typeof PaginationPreviousPrimitive>) {
  return (
    <PaginationPreviousPrimitive
      className={cn(buttonVariants({ variant: "outline" }), className)}
      {...props}
    />
  );
}

function PaginationNext({ className, ...props }: ComponentProps<typeof PaginationNextPrimitive>) {
  return (
    <PaginationNextPrimitive
      className={cn(buttonVariants({ variant: "outline" }), className)}
      {...props}
    />
  );
}

export { Pagination, PaginationNext, PaginationPrevious };
