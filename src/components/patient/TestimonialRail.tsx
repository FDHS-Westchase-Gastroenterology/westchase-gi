"use client";

import { useRef } from "react";

import { ChevronLeft, ChevronRight, Star } from "@/components/icons";
import { testimonials } from "@/lib/patient-site/testimonials";

interface TestimonialRailProps {
  label: string;
  prevLabel: string;
  nextLabel: string;
}

/**
 * The 11 published patient testimonials, verbatim, on a scroll-snap rail.
 * Native touch scrolling; buttons assist pointer users.
 */
export function TestimonialRail({ label, prevLabel, nextLabel }: Readonly<TestimonialRailProps>) {
  const railRef = useRef<HTMLUListElement | null>(null);

  function scroll(dir: 1 | -1) {
    const rail = railRef.current;
    if (!rail) return;
    const card = rail.firstElementChild;
    const step = card instanceof HTMLElement ? card.offsetWidth + 16 : 360;
    // In RTL the rail flows right-to-left: "next" content sits to the left.
    const sign = getComputedStyle(rail).direction === "rtl" ? -dir : dir;
    rail.scrollBy({ left: sign * step, behavior: "smooth" });
  }

  return (
    <div>
      <ul ref={railRef} className="rail" aria-label={label}>
        {testimonials.map((t) => (
          <li key={t.name + t.quote.slice(0, 16)}>
            {/* Quotes are published verbatim in English (never translated), so
                each card is an LTR island even when the page is RTL. */}
            <figure dir="ltr" className="card flex flex-col gap-5 p-7">
              <div>
                <p className="flex gap-0.5 text-[var(--color-amber)]" aria-hidden="true">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star key={i} className="h-4 w-4" />
                  ))}
                </p>
                <blockquote className="mt-4">
                  <p className="text-[0.98rem] leading-relaxed">“{t.quote}”</p>
                </blockquote>
              </div>
              <figcaption className="font-bold text-[var(--color-ink)]">{t.name}</figcaption>
            </figure>
          </li>
        ))}
      </ul>
      <div className="container-x mt-5 flex gap-2">
        <button
          type="button"
          onClick={() => {
            scroll(-1);
          }}
          aria-label={prevLabel}
          className="rounded-full border-[1.5px] border-[var(--color-line-2)] p-2.5 transition-colors hover:border-[var(--color-navy)] hover:bg-white"
        >
          <ChevronLeft className="h-5 w-5 rtl:-scale-x-100" />
        </button>
        <button
          type="button"
          onClick={() => {
            scroll(1);
          }}
          aria-label={nextLabel}
          className="rounded-full border-[1.5px] border-[var(--color-line-2)] p-2.5 transition-colors hover:border-[var(--color-navy)] hover:bg-white"
        >
          <ChevronRight className="h-5 w-5 rtl:-scale-x-100" />
        </button>
      </div>
    </div>
  );
}
