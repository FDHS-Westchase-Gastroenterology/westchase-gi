import { cn } from "cn";
import Link from "next/link";
import type { ReactNode } from "react";

import type { FormLocale, FormWorkflow } from "@/domains/practice/external-forms";
import { localeNames, site } from "@/domains/practice/site";

import { FORM_TITLES } from "./titles";

const FORM_LOCALES: readonly FormLocale[] = ["en", "es"];

const COPY = {
  en: {
    disclaimer:
      "Preview Proof-of-Concept — Simulated Hushforms Experience · Do not enter real patient information",
    badge: "Simulated Encrypted Web Form",
    language: "Form language",
    required: "Please answer every question not marked optional.",
    back: "Return to Westchase GI preview",
  },
  es: {
    disclaimer:
      "Prueba de concepto — Experiencia simulada de Hushforms · No ingrese información real de pacientes",
    badge: "Formulario web cifrado (simulado)",
    language: "Idioma del formulario",
    required: "Responda todas las preguntas que no estén marcadas como opcionales.",
    back: "Volver a la vista previa de Westchase GI",
  },
} as const;

/** The page on this site whose link opened the form. */
const RETURN_PAGES = {
  "appointment-request": "appointment",
  "new-patient": "new-patients",
} as const satisfies Record<FormWorkflow, string>;

interface PreviewFormShellProps {
  lang: FormLocale;
  workflow: FormWorkflow;
  children: ReactNode;
}

/**
 * The frame around a simulated form. It looks like another company's page on
 * purpose, as a Hushforms page would: none of this site's header or footer.
 */
export function PreviewFormShell({ lang, workflow, children }: Readonly<PreviewFormShellProps>) {
  const t = COPY[lang];
  return (
    <div lang={lang} className="min-h-dvh bg-slate-100 pb-16">
      <p className="sticky top-0 z-(--z-header) border-b-4 border-amber bg-navy-2 px-5 py-3 text-center text-[0.9rem] leading-snug font-bold text-on-dark">
        {t.disclaimer}
      </p>
      <header className="border-b border-line-2 bg-white">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
          <div>
            <p className="font-extrabold text-ink">{site.name}</p>
            <a href={site.phone.href} className="link-plain bidi-ltr text-[0.95rem]">
              {site.phone.display}
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="rounded-full bg-slate-100 px-3 py-1 text-[0.82rem] font-bold text-muted-ink">
              {t.badge}
            </span>
            <nav aria-label={t.language} className="flex divide-x divide-line-2 text-[0.95rem]">
              {FORM_LOCALES.map((target) => (
                <Link
                  key={target}
                  href={`/preview/forms/${workflow}/${target}`}
                  prefetch={false}
                  lang={target}
                  aria-current={target === lang ? "page" : undefined}
                  className={cn(
                    "px-3 py-1 first:ps-0 last:pe-0",
                    target === lang ? "font-extrabold text-ink" : "text-teal-ink underline",
                  )}
                >
                  {localeNames[target]}
                </Link>
              ))}
            </nav>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 pt-9 sm:px-5">
        <h1 className="h2">{FORM_TITLES[workflow][lang]}</h1>
        <p className="mt-2 mb-6">{t.required}</p>
        {children}
        <p className="mt-10 text-center text-[0.95rem]">
          <Link href={`/${lang}/${RETURN_PAGES[workflow]}`} prefetch={false} className="link-plain">
            {t.back}
          </Link>
        </p>
      </main>
    </div>
  );
}
