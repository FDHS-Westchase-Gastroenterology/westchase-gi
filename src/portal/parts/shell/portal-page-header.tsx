import Link from "next/link";
import type { ReactNode } from "react";

import { ChevronLeft } from "@/design/icons";

function hasContent(node: ReactNode): boolean {
  return node !== undefined && node !== null && node !== false && node !== "";
}

export function PortalPageHeader({
  title,
  description,
  actions,
  back,
  meta,
}: Readonly<{
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
  meta?: ReactNode;
}>) {
  return (
    <header className="portal-page-header">
      <div className="min-w-0">
        {back !== undefined ? (
          <Link href={back.href} className="portal-back-link print-hide">
            <ChevronLeft className="h-4 w-4" />
            {back.label}
          </Link>
        ) : null}
        <h1 className="portal-page-title">{title}</h1>
        {hasContent(description) ? <p className="portal-page-description">{description}</p> : null}
        {hasContent(meta) ? <div className="portal-page-meta">{meta}</div> : null}
      </div>
      {hasContent(actions) ? <div className="portal-page-actions print-hide">{actions}</div> : null}
    </header>
  );
}
