"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Check, Globe, X } from "@/design/icons";
import { createDialogController } from "@/design/ui/controllers";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/design/ui/dialog";
import { localeNames, locales, pathInLocale } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";
import type { LocaleProps } from "@/site/localization/i18n";
import {
  browserLocale,
  dismissLanguageChoice,
  hasCompletedLanguageChoice,
  LANGUAGE_TRIGGER_ID,
  rememberLocale,
} from "@/site/localization/locale-preference";
import { trackOn } from "@/site/telemetry/telemetry-client";

/**
 * Evidence-gated first-visit chooser (I4). The dialog auto-opens only on
 * positive evidence of a mismatch: the browser's top supported language
 * differs from the served locale and the visitor holds no remembered choice.
 * When the site already guessed right, the first paint is hero and banner
 * alone — the header Language menu remains the always-available way to
 * switch. The evidence is computed client-side (navigator.languages) so it
 * never depends on a response-cache-friendly transport.
 */
export function LanguageChooser({ locale, dict }: LocaleProps) {
  /* Opened with the language to suggest. */
  const [chooser] = useState(() => createDialogController<Locale>());
  const pathname = usePathname() || `/${locale}`;
  const router = useRouter();
  const copy = dict.common.languageChooser;

  useEffect(() => {
    if (chooser.isOpen() || hasCompletedLanguageChoice()) return;
    const candidate = browserLocale();
    if (candidate === locale) return;
    void chooser.open({ payload: candidate });
    trackOn("chooser_shown", pathname, locale);
    // oxlint-disable-next-line react/exhaustive-deps
  }, [locale]);

  function finish(target: Locale) {
    rememberLocale(target);
    trackOn(
      target === locale
        ? "chooser_kept_current"
        : target === chooser.getPayload()
          ? "chooser_accepted_hint"
          : "chooser_switched",
      pathname,
      locale,
    );
    if (target !== locale) router.push(pathInLocale(pathname, target));
  }

  function dismiss() {
    dismissLanguageChoice();
    trackOn("chooser_dismissed", pathname, locale);
  }

  return (
    <Dialog
      controller={chooser}
      /* An interruption nobody asked for waits for an answer: a stray press
         beside it is not one. */
      closeOnOutsidePress={false}
      onOpenChange={(open, { returnValue }) => {
        if (open) return;
        const chosen = locales.find((target) => target === returnValue);
        if (chosen === undefined) dismiss();
        else finish(chosen);
      }}
    >
      <DialogBackdrop className="language-dialog-dim" />
      <DialogContent<Locale>
        className="language-dialog max-[30rem]:mb-0"
        /* The badge and focus belong to the browser's language: the
           mismatch is the dialog's whole reason to open. */
        initialFocus="[data-suggested]"
        finalFocus={`#${LANGUAGE_TRIGGER_ID}`}
      >
        {({ payload: suggested }) => (
          <>
            <div className="flex items-center justify-between px-5 pt-5 max-[30rem]:px-4 max-[30rem]:pt-4">
              <span
                className="grid size-11 place-items-center rounded-full bg-navy text-amber"
                aria-hidden="true"
              >
                <Globe className="size-[1.35rem]" />
              </span>
            </div>
            <div className="px-8 pt-[0.65rem] pb-8 max-[30rem]:px-5 max-[30rem]:pt-2 max-[30rem]:pb-5">
              <p className="mb-[0.2rem] text-[0.8rem] font-extrabold tracking-[0.08em] text-teal-ink uppercase">
                {copy.eyebrow}
              </p>
              <DialogTitle className="text-[length:var(--step-2)]">{copy.title}</DialogTitle>
              <DialogDescription className="mt-[0.6rem]">{copy.description}</DialogDescription>
              <div className="mt-6 grid grid-cols-2 gap-[0.65rem] max-[30rem]:mt-4 max-[30rem]:grid-cols-1 max-[30rem]:gap-2">
                {locales.map((target) => (
                  <DialogClose
                    key={target}
                    value={target}
                    lang={target}
                    data-suggested={target === suggested ? "" : undefined}
                    className="flex min-h-14 items-center justify-between gap-3 rounded-(--radius) border border-line-2 bg-white px-[0.9rem] py-[0.7rem] text-start text-[1.05rem] font-bold text-ink transition-[border-color,background-color,transform] duration-150 ease-in-out hover:-translate-y-px hover:border-teal hover:bg-mint motion-reduce:transition-none max-[30rem]:min-h-[3.25rem]"
                  >
                    <span>{localeNames[target]}</span>
                    {target === suggested ? (
                      <span className="inline-flex flex-none items-center gap-1 text-[0.78rem] font-extrabold text-teal-ink">
                        <Check className="size-4" aria-hidden="true" />
                        {copy.suggested}
                      </span>
                    ) : null}
                  </DialogClose>
                ))}
              </div>
              <DialogClose
                value={locale}
                className="mt-4 min-h-11 font-extrabold text-teal-ink underline decoration-1 underline-offset-[0.2em]"
              >
                {copy.continue}
              </DialogClose>
            </div>
            <DialogClose
              aria-label={copy.close}
              className="absolute top-5 right-5 grid size-11 place-items-center rounded-full text-muted-ink transition-[background-color,color] duration-150 hover:bg-mint hover:text-ink max-[30rem]:top-4 max-[30rem]:right-4"
            >
              <X className="size-5" />
            </DialogClose>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
