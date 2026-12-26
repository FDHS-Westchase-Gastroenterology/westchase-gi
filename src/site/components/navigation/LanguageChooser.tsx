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
import type { Dictionary } from "@/site/localization/i18n";
import {
  browserLocale,
  dismissLanguageChoice,
  hasCompletedLanguageChoice,
  LANGUAGE_TRIGGER_ID,
  rememberLocale,
} from "@/site/localization/locale-preference";
import { routeTemplateFor, track } from "@/site/telemetry/telemetry-client";

interface LanguageChooserProps {
  locale: Locale;
  dict: Dictionary;
}

/**
 * Evidence-gated first-visit chooser (I4). The dialog auto-opens only on
 * positive evidence of a mismatch: the browser's top supported language
 * differs from the served locale and the visitor holds no remembered choice.
 * When the site already guessed right, the first paint is hero and banner
 * alone — the header Language menu remains the always-available way to
 * switch. The evidence is computed client-side (navigator.languages) so it
 * never depends on a response-cache-friendly transport.
 */
export function LanguageChooser({ locale, dict }: Readonly<LanguageChooserProps>) {
  /* Opened with the language to suggest. */
  const [chooser] = useState(() => createDialogController<Locale>());
  const pathname = usePathname() || `/${locale}`;
  const router = useRouter();
  const copy = dict.common.languageChooser;

  function trackChooser(
    event:
      | "chooser_shown"
      | "chooser_accepted_hint"
      | "chooser_switched"
      | "chooser_kept_current"
      | "chooser_dismissed",
  ) {
    const template = routeTemplateFor(pathname);
    if (template !== null && template !== "") track(event, template, locale);
  }

  useEffect(() => {
    if (chooser.isOpen() || hasCompletedLanguageChoice()) return;
    const candidate = browserLocale();
    if (candidate === locale) return;
    void chooser.open({ payload: candidate });
    trackChooser("chooser_shown");
    // oxlint-disable-next-line react/exhaustive-deps
  }, [locale]);

  function finish(target: Locale) {
    rememberLocale(target);
    trackChooser(
      target === locale
        ? "chooser_kept_current"
        : target === chooser.getPayload()
          ? "chooser_accepted_hint"
          : "chooser_switched",
    );
    if (target !== locale) router.push(pathInLocale(pathname, target));
  }

  function dismiss() {
    dismissLanguageChoice();
    trackChooser("chooser_dismissed");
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
            <div className="language-dialog__header">
              <span className="language-dialog__mark" aria-hidden="true">
                <Globe />
              </span>
            </div>
            <div className="language-dialog__body">
              <p className="language-dialog__eyebrow">{copy.eyebrow}</p>
              <DialogTitle>{copy.title}</DialogTitle>
              <DialogDescription>{copy.description}</DialogDescription>
              <div className="language-dialog__options">
                {locales.map((target) => (
                  <DialogClose
                    key={target}
                    value={target}
                    lang={target}
                    data-suggested={target === suggested ? "" : undefined}
                    className="language-dialog__option"
                  >
                    <span>{localeNames[target]}</span>
                    {target === suggested ? (
                      <span className="language-dialog__suggested">
                        <Check aria-hidden="true" />
                        {copy.suggested}
                      </span>
                    ) : null}
                  </DialogClose>
                ))}
              </div>
              <DialogClose value={locale} className="language-dialog__continue">
                {copy.continue}
              </DialogClose>
            </div>
            <DialogClose aria-label={copy.close} className="language-dialog__close">
              <X />
            </DialogClose>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
