import Link from "next/link";

import { ArrowRight } from "@/design/icons";

interface ContentLinkItem {
  readonly key: string;
  readonly href: string;
  readonly title: string;
  readonly subtitle: string;
}

/** Shared hairline arrow-link list for Procedure Prep and Patient Education directories. */
export function ContentLinkList({
  items,
  spacing = "compact",
}: Readonly<{ items: readonly ContentLinkItem[]; spacing?: "compact" | "relaxed" }>) {
  const relaxed = spacing === "relaxed";
  return (
    <ul
      className={`${relaxed ? "mt-7" : "mt-6"} divide-y divide-[var(--color-line)] border-y border-[var(--color-line)]`}
    >
      {items.map((item) => (
        <li key={item.key}>
          <Link
            href={item.href}
            className={`group flex items-baseline justify-between gap-6 ${relaxed ? "py-4.5" : "py-4"}`}
          >
            <span className="min-w-0">
              <span
                className={`block leading-snug text-[var(--color-ink)] transition-colors group-hover:text-[var(--color-teal-ink)] ${relaxed ? "text-[1.15rem]" : "text-[1.12rem]"}`}
              >
                {item.title}
              </span>
              <span
                className={`measure mt-1 block text-[var(--color-body)] ${relaxed ? "text-[0.95rem]" : "text-[0.93rem]"}`}
              >
                {item.subtitle}
              </span>
            </span>
            <ArrowRight className="h-4 w-4 flex-none translate-y-0.5 text-[var(--color-teal-ink)] transition-transform duration-300 group-hover:translate-x-1" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
