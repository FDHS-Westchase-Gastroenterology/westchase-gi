import { cn } from "cn";
import Link from "next/link";
import type { ReactNode } from "react";

interface PageHeroProps {
  title: string;
  lead?: string;
  back?: Readonly<{ href: string; label: string; className?: string }>;
  before?: ReactNode;
  sectionClassName?: string;
  headingClassName?: string;
  children?: ReactNode;
}

/** Internal-page opener: mint band, optional back-link (tight measure), display heading, and lead. */
export function PageHero({
  title,
  lead,
  back,
  before,
  sectionClassName,
  headingClassName,
  children,
}: Readonly<PageHeroProps>) {
  return (
    <section
      className={cn("border-b border-[var(--color-line)] bg-[var(--color-mint)]", sectionClassName)}
    >
      <div className={cn(back ? "container-tight" : "container-x", "section-sm")}>
        {before}
        {back ? (
          <Link href={back.href} className={cn("link-line text-[0.95rem]", back.className)}>
            <span aria-hidden className="inline-block rtl:-scale-x-100">
              ←
            </span>{" "}
            {back.label}
          </Link>
        ) : null}
        <h1 className={cn("h1 heading-tick", back && "mt-6", headingClassName)}>{title}</h1>
        {lead !== undefined && lead !== "" ? (
          <p className="lead measure mt-4 text-[var(--color-body)]">{lead}</p>
        ) : null}
        {children}
      </div>
    </section>
  );
}
