"use client";

import Image from "next/image";
import { useActionState, useEffect, useState } from "react";

import { Button } from "@/design/ui/button";
import { CodeInput } from "@/design/ui/code-input";
import { createOTPInputController } from "@/design/ui/controllers";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/design/ui/field";
import { restartSignInAction, verifyFactorAction } from "@/domains/staff/sign-in-actions";

const textActionClassName =
  "inline-flex min-h-11 items-center justify-center py-2 text-sm font-bold text-[var(--color-teal-ink)] underline underline-offset-2";

/** What a new authenticator is set up with: a code to scan, or the same key to type. */
export interface AuthenticatorSetup {
  readonly image: string;
  readonly key: string;
}

function SetupSteps({ setup }: Readonly<{ setup: AuthenticatorSetup }>) {
  return (
    <ol className="mt-6 list-decimal space-y-4 pl-5 text-sm text-[var(--color-ink)]">
      <li>
        Install an authenticator app on your phone, such as Google Authenticator, Microsoft
        Authenticator or 1Password.
      </li>
      <li>
        In the app, add an account and scan this code.
        <Image
          src={setup.image}
          alt="Setup code for your authenticator app"
          width={184}
          height={184}
          unoptimized
          data-ui-redact
          className="mt-3 rounded-[var(--radius)] border border-[var(--color-line)] bg-white p-2"
        />
        <details className="mt-3">
          <summary className="min-h-11 cursor-pointer py-2 font-bold text-[var(--color-teal-ink)]">
            Can’t scan it?
          </summary>
          <p className="mt-1 text-[var(--color-muted-ink)]">
            Choose to enter a setup key in the app, and type this one.
          </p>
          <code
            data-testid="authenticator-key"
            data-ui-redact
            className="mt-2 block rounded-[var(--radius)] bg-[var(--color-mint-2)] px-3 py-2 font-mono text-sm leading-relaxed break-all"
          >
            {setup.key}
          </code>
        </details>
      </li>
      <li>Enter the six digits the app shows.</li>
    </ol>
  );
}

export function FactorForm({ setup }: Readonly<{ setup: AuthenticatorSetup | null }>) {
  const [state, formAction, pending] = useActionState(verifyFactorAction, null);
  const over = state?.over === true;
  const [code] = useState(createOTPInputController);

  /* A refused code empties the field; focus goes back to it, so the next
     code from the app is typed without reaching for the pointer. */
  useEffect(() => {
    if (state !== null && !state.over) code.focus();
  }, [state, code]);

  return (
    <>
      {setup === null || over ? null : <SetupSteps setup={setup} />}
      {over ? (
        <p
          role="alert"
          className="mt-6 rounded-[var(--radius)] bg-[var(--color-amber-soft)] px-4 py-3 text-sm font-bold text-[var(--color-ink)]"
        >
          {state.error}
        </p>
      ) : (
        <form action={formAction} className="mt-6">
          <FieldGroup>
            <Field name="code" invalid={state !== null} disabled={pending}>
              <FieldLabel>Code from your app</FieldLabel>
              <CodeInput
                controller={code}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus={setup === null}
                required
                data-ui-redact
              />
              {state === null ? null : (
                <FieldError className="mt-3 rounded-[var(--radius)] bg-[var(--color-amber-soft)] px-4 py-3 text-sm font-bold text-[var(--color-ink)]">
                  {state.error}
                </FieldError>
              )}
            </Field>
            <Button
              type="submit"
              disabled={pending}
              className="min-h-11 w-full disabled:cursor-wait disabled:opacity-65"
            >
              {pending ? "Checking…" : setup === null ? "Sign in" : "Finish setup and sign in"}
            </Button>
          </FieldGroup>
        </form>
      )}
      <form action={restartSignInAction} className="mt-3 text-center">
        <button type="submit" className={textActionClassName}>
          Start again
        </button>
      </form>
    </>
  );
}
