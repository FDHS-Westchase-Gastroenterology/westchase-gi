"use client";

import { ChevronLeft, ChevronRight, Star } from "@/design/icons";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  CarouselViewport,
} from "@/design/ui/carousel";
import { testimonials } from "@/site/content/testimonials";

interface TestimonialRailProps {
  label: string;
  /** What a screen reader calls the rail and one of its cards, in the page's language. */
  roleLabel: string;
  slideLabel: string;
  prevLabel: string;
  nextLabel: string;
}

/**
 * The 11 published patient testimonials, verbatim, on a scroll-snap rail.
 * Native touch scrolling; buttons, arrow keys and a mouse drag assist
 * pointer and keyboard users.
 */
export function TestimonialRail({
  label,
  roleLabel,
  slideLabel,
  prevLabel,
  nextLabel,
}: Readonly<TestimonialRailProps>) {
  return (
    <Carousel aria-label={label} aria-roledescription={roleLabel}>
      <CarouselViewport className="rail">
        <CarouselContent className="rail__row">
          {testimonials.map((t, index) => (
            <CarouselItem
              key={t.name + t.quote.slice(0, 16)}
              aria-label={`${t.name} (${String(index + 1)}/${String(testimonials.length)})`}
              aria-roledescription={slideLabel}
            >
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
            </CarouselItem>
          ))}
        </CarouselContent>
      </CarouselViewport>
      <div className="container-x mt-5 flex gap-2">
        <CarouselPrevious aria-label={prevLabel}>
          <ChevronLeft className="h-5 w-5 rtl:-scale-x-100" />
        </CarouselPrevious>
        <CarouselNext aria-label={nextLabel}>
          <ChevronRight className="h-5 w-5 rtl:-scale-x-100" />
        </CarouselNext>
      </div>
    </Carousel>
  );
}
