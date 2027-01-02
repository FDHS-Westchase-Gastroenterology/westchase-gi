"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

interface RevealProps {
  children: ReactNode;
  className?: string;
  /** Stagger step (clamped to 0–4). */
  delay?: number;
  variant?: "up" | "fade" | "right";
}

/**
 * Reveal-on-scroll wrapper. Content is fully visible by default; the entrance
 * animation is applied only when JS is available and motion is allowed
 * (see globals.css `html.js .reveal`). A failsafe timeout guarantees content
 * is never left hidden on headless renders or missing IntersectionObserver.
 */
export function Reveal({
  children,
  className = "",
  delay = 0,
  variant = "up",
}: Readonly<RevealProps>) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (!("IntersectionObserver" in globalThis)) {
      const raf = requestAnimationFrame(() => {
        setShown(true);
      });
      return () => {
        cancelAnimationFrame(raf);
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setShown(true);
            io.disconnect();
          }
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
    );
    io.observe(el);
    const failsafe = window.setTimeout(() => {
      setShown(true);
    }, 1500);
    return () => {
      io.disconnect();
      window.clearTimeout(failsafe);
    };
  }, []);

  const clampedDelay = Math.min(4, Math.max(0, Math.trunc(delay)));

  return (
    <div
      ref={ref}
      className={`reveal ${shown ? "is-visible" : ""} ${className}`.trim()}
      data-reveal={variant}
      data-delay={clampedDelay || undefined}
    >
      {children}
    </div>
  );
}
