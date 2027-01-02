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
    <header className="mb-6 flex flex-col gap-5 md:mb-8 md:flex-row md:items-end md:justify-between md:gap-8">
      <div className="min-w-0">
        {back !== undefined ? (
          <Link
            href={back.href}
            className="print-hide mb-[0.55rem] inline-flex min-h-11 items-center gap-[0.3rem] text-[0.88rem] font-[780] text-teal-ink"
          >
            <ChevronLeft className="h-4 w-4" />
            {back.label}
          </Link>
        ) : null}
        <h1 className="max-w-[20ch] text-[clamp(1.75rem,5vw,2.4rem)] leading-[1.08] font-[var(--font-body),Arial,sans-serif] font-black tracking-[-0.025em] text-balance text-ink">
          {title}
        </h1>
        {hasContent(description) ? (
          <p className="mt-[0.55rem] max-w-[68ch] text-[0.95rem] leading-[1.6] text-muted-ink">
            {description}
          </p>
        ) : null}
        {hasContent(meta) ? (
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-[0.45rem] text-[0.82rem] text-muted-ink tabular-nums">
            {meta}
          </div>
        ) : null}
      </div>
      {hasContent(actions) ? (
        <div className="print-hide flex flex-wrap items-center gap-[0.65rem] md:justify-end">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
