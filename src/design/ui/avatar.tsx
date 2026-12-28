"use client";

import {
  AvatarFallback as AvatarFallbackPrimitive,
  Avatar as AvatarPrimitive,
} from "@ui-sdk/react/avatar";

import { classed } from "./classed";

/* Small 24px initials disc in navy-900 on navy-100. */

const Avatar = classed(
  AvatarPrimitive,
  "group/avatar relative flex size-6 shrink-0 rounded-full select-none",
);

const AvatarFallback = classed(
  AvatarFallbackPrimitive,
  "flex size-full items-center justify-center rounded-full bg-navy-100 text-[0.625rem] font-bold text-navy-900",
);

export { Avatar, AvatarFallback };
