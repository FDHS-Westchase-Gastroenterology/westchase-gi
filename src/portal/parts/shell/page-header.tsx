import { cn } from "cn";
import Link from "next/link";
import type { ReactNode } from "react";

import { ChevronLeft } from "@/design/icons";

/* The header every page of the portal wears (portal-shell.css): the title at
   one size on one line of the canvas, what steers the page beside it, and
   the page's commands opposite. A page says what it is with its title and
   what it does with its controls; the header carries no description. */

/** The canvas column a page's header and content share. */
export function Page({
  className,
  children,
  ...section
}: Readonly<{ className?: string; children: ReactNode; "aria-labelledby"?: string }>) {
  return (
    <section className={cn("portal-page", className)} {...section}>
      {children}
    </section>
  );
}

export function PageHeader({
  title,
  titleId,
  beside,
  actions,
  back,
  className,
}: Readonly<{
  title: ReactNode;
  titleId?: string;
  /** What sits on the title's line: Home's greeting, the Schedule's dates. */
  beside?: ReactNode;
  /** The page's commands; one of them is primary. */
  actions?: ReactNode;
  back?: { href: string; label: string };
  className?: string;
}>) {
  return (
    <header className={cn("portal-page-head", className)}>
      <div className="portal-page-heading">
        <div className="portal-page-titles">
          {back === undefined ? null : (
            <Link href={back.href} className="portal-back-link print-hide">
              <ChevronLeft className="size-4" />
              {back.label}
            </Link>
          )}
          <h1 id={titleId} className="portal-page-title" tabIndex={-1}>
            {title}
          </h1>
        </div>
        {beside}
      </div>
      {actions === undefined || actions === null ? null : (
        <div className="portal-page-actions print-hide">{actions}</div>
      )}
    </header>
  );
}
