"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

import { Check } from "@/design/icons";
import { Button } from "@/design/ui/button";
import type { FormLocale } from "@/domains/practice/external-forms";
import { site } from "@/domains/practice/site";

const COPY = {
  en: {
    demo: "This is a demo. Nothing was sent or saved.",
    call: "Call",
    text: "Text",
    reset: "Reset demo",
  },
  es: {
    demo: "Esto es una demostración. No se envió ni se guardó nada.",
    call: "Llame al",
    text: "Texto al",
    reset: "Reiniciar demostración",
  },
} as const;

interface DemoReceiptProps {
  heading: string;
  children: ReactNode;
  lang: FormLocale;
  onReset: () => void;
}

/** What the patient sees after submitting. It takes focus as it appears. */
export function DemoReceipt({ heading, children, lang, onReset }: Readonly<DemoReceiptProps>) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  const t = COPY[lang];
  return (
    <section data-testid="demo-receipt" className="card p-6 sm:p-8">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-mint-2 text-teal-ink">
        <Check className="h-6 w-6" />
      </span>
      <h2 ref={headingRef} tabIndex={-1} className="h3 mt-4 outline-none">
        {heading}
      </h2>
      <div className="mt-3 grid gap-3">{children}</div>
      <p className="mt-5 flex flex-wrap gap-x-6 gap-y-2 font-bold text-ink">
        <a href={site.phone.href} className="link-plain">
          {t.call} <span className="bidi-ltr">{site.phone.display}</span>
        </a>
        <a href={site.textLine.href} className="link-plain">
          {t.text} <span className="bidi-ltr">{site.textLine.display}</span>
        </a>
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line pt-5">
        <Button variant="outline" onClick={onReset}>
          {t.reset}
        </Button>
        <p className="text-[0.9rem] text-muted-ink">{t.demo}</p>
      </div>
    </section>
  );
}
