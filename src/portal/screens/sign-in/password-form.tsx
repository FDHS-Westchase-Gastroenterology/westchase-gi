"use client";

import Link from "next/link";
import { useActionState, useLayoutEffect } from "react";
import type { ReactNode } from "react";

import { Button } from "@/design/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/design/ui/field";
import {
  PasswordInput,
  PasswordInputControl,
  PasswordInputToggle,
} from "@/design/ui/password-input";
import { recoverPasswordAction, setPasswordAction } from "@/domains/staff/sign-in-actions";
import type { PasswordAuthFlow } from "@/platform/session/password-flow";

function PasswordField({
  name,
  label,
  invalid,
  children,
}: Readonly<{
  name: string;
  label: string;
  invalid: boolean;
  children?: ReactNode;
}>) {
  return (
    <Field name={name} invalid={invalid}>
      <FieldLabel>{label}</FieldLabel>
      <PasswordInput autoComplete="new-password" required>
        <PasswordInputControl minLength={12} maxLength={1024} />
        <PasswordInputToggle />
      </PasswordInput>
      {children}
    </Field>
  );
}

export function PasswordForm({
  mode,
  recoveryTokenHash,
}: Readonly<{
  mode: PasswordAuthFlow;
  recoveryTokenHash?: string;
}>) {
  const hasRecoveryToken = recoveryTokenHash !== undefined && recoveryTokenHash !== "";
  const [state, formAction, pending] = useActionState(
    hasRecoveryToken ? recoverPasswordAction : setPasswordAction,
    null,
  );
  const hasError = state !== null;
  const changeCommitted = state?.changeCommitted === true;

  useLayoutEffect(() => {
    // A server-action error render can restore the document's original URL,
    // Including its fragment. Keep the recovery bearer out of the address bar
    // While preserving the hidden value needed for a bounded retry.
    if (hasRecoveryToken && window.location.hash !== "") {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [hasRecoveryToken, recoveryTokenHash, state]);

  return (
    <form action={formAction} className="mt-7">
      {hasRecoveryToken ? <input type="hidden" name="tokenHash" value={recoveryTokenHash} /> : null}
      <FieldGroup>
        <FieldSet className="gap-5" disabled={pending}>
          <FieldLegend className="sr-only">Choose a password</FieldLegend>
          <FieldDescription>
            Use at least 12 characters. Password managers and pasted passwords are supported.
          </FieldDescription>
          <PasswordField name="password" label="New password" invalid={hasError} />
          <PasswordField name="passwordConfirmation" label="Confirm password" invalid={hasError}>
            {hasError ? (
              <FieldError className="mt-3 rounded-[var(--radius)] bg-[var(--color-amber-soft)] px-4 py-3 text-sm font-bold text-[var(--color-ink)]">
                {state.error}
              </FieldError>
            ) : null}
          </PasswordField>
        </FieldSet>
        {changeCommitted && mode === "recovery" ? (
          <div className="rounded-[var(--radius)] border border-[var(--color-line)] p-4 text-sm text-[var(--color-muted-ink)]">
            <p>Do not repeat the reset. Your new password is already active.</p>
            <Link
              href="/admin/login"
              className="mt-2 inline-flex min-h-11 items-center font-bold text-[var(--color-teal-ink)] underline underline-offset-2"
            >
              Sign in with the new password
            </Link>
          </div>
        ) : null}
        {!changeCommitted ? (
          <Button
            type="submit"
            disabled={pending}
            className="min-h-11 w-full disabled:cursor-wait disabled:opacity-65"
          >
            {pending
              ? "Saving…"
              : mode === "recovery"
                ? "Set password and continue"
                : "Set password"}
          </Button>
        ) : null}
      </FieldGroup>
    </form>
  );
}
