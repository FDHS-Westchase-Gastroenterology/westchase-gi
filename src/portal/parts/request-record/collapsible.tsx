"use client";

import { cn } from "cn";
import type { ComponentProps } from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/design/ui/collapsible";

import "./request-record.css";

/* The full record's request details: ui/collapsible under this surface's paint, in
   request-record.css under `.wgi-disclosure`. That file owns the panel's height motion too, so the
   shared panel's own is off. A closed panel stays mounted-but-hidden only while it animates out. */

function HomeCollapsible({ className, ...props }: ComponentProps<typeof Collapsible>) {
  return <Collapsible className={cn("wgi-disclosure", className)} {...props} />;
}

function HomeCollapsibleTrigger({
  className,
  ...props
}: ComponentProps<typeof CollapsibleTrigger>) {
  return <CollapsibleTrigger className={cn("wgi-disclosure-trigger", className)} {...props} />;
}

function HomeCollapsiblePanel({
  className,
  ...props
}: Omit<ComponentProps<typeof CollapsibleContent>, "motion">) {
  return (
    <CollapsibleContent
      motion="none"
      className={cn("wgi-disclosure-panel", className)}
      {...props}
    />
  );
}

export { HomeCollapsible, HomeCollapsiblePanel, HomeCollapsibleTrigger };
