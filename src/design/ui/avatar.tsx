"use client";

import {
  AvatarFallback as AvatarFallbackPrimitive,
  Avatar as AvatarPrimitive,
} from "@ui-sdk/react/avatar";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk Avatar: a person's initials in a disc, navy-900 bold on navy-100,
 * the portal's people tint. The small size sets its initials at 10px so two
 * letters sit inside 24px.
 */

function Avatar({
  className,
  size = "default",
  ...props
}: ComponentProps<typeof AvatarPrimitive> & {
  size?: "default" | "sm" | "lg";
}) {
  return (
    <AvatarPrimitive
      data-size={size}
      className={cn(
        "group/avatar relative flex size-8 shrink-0 rounded-full select-none data-[size=lg]:size-10 data-[size=sm]:size-6",
        className,
      )}
      {...props}
    />
  );
}

function AvatarFallback({ className, ...props }: ComponentProps<typeof AvatarFallbackPrimitive>) {
  return (
    <AvatarFallbackPrimitive
      className={cn(
        "flex size-full items-center justify-center rounded-full bg-navy-100 text-sm font-bold text-navy-900 group-data-[size=sm]/avatar:text-[0.625rem]",
        className,
      )}
      {...props}
    />
  );
}

export { Avatar, AvatarFallback };
