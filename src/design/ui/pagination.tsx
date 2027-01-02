"use client";

import {
  PaginationNext as PaginationNextPrimitive,
  PaginationPrevious as PaginationPreviousPrimitive,
  Pagination as PaginationPrimitive,
} from "@ui-sdk/react/pagination";

import { buttonVariants } from "./button-variants";
import { classed } from "./classed";

/*
 * The ui-sdk Pagination: the steps between the pages of a long list. With
 * `getHref` the steps are links, so paging works before scripts load; pass
 * the router's link to a step's `render`. The steps wear the button recipe.
 */
const Pagination = classed(PaginationPrimitive, "flex items-center gap-3");

const PaginationPrevious = classed(
  PaginationPreviousPrimitive,
  buttonVariants({ variant: "outline" }),
);

const PaginationNext = classed(PaginationNextPrimitive, buttonVariants({ variant: "outline" }));

export { Pagination, PaginationNext, PaginationPrevious };
