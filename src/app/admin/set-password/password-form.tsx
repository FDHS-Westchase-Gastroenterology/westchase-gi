"use client";

import Link from "next/link";
import { useActionState, useLayoutEffect } from "react";

import { Button } from "@/design/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/design/ui/field";
import { Input } from "@/design/ui/input";
import { recoverPasswordAction, setPasswordAction } from "@/domains/staff/sign-in-actions";
import type { SetPasswordActionState } from "@/domains/staff/sign-in-actions";
import type { PasswordAuthFlow } from "@/platform/session/password-flow";

const INITIAL_STATE: SetPasswordActionState = {
  error: null,
  changeCommitted: false,
};

function PasswordField({
  id,
  name,
  label,
  pending,
  hasError,
}: Readonly<{
  id: string;
  name: string;
  label: string;
  pending: boolean;
  hasError: boolean;
}>) {
  return (
    <Field data-disabled={pending || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        name={name}
        type="password"
        autoComplete="new-password"
        minLength={12}
        maxLength={1024}
        required
        disabled={pending}
        aria-invalid={hasError ? true : undefined}
        aria-describedby={hasError ? "password-policy password-error" : "password-policy"}
      />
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
    INITIAL_STATE,
  );
  const hasError = state.error !== null && state.error !== "";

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
        <FieldDescription id="password-policy">
          Use at least 12 characters. Password managers and pasted passwords are supported.
        </FieldDescription>
        <PasswordField
          id="new-password"
          name="password"
          label="New password"
          pending={pending}
          hasError={hasError}
        />
        <PasswordField
          id="confirm-password"
          name="passwordConfirmation"
          label="Confirm password"
          pending={pending}
          hasError={hasError}
        />
        {hasError ? (
          <p
            id="password-error"
            role="alert"
            aria-live="polite"
            className="rounded-[var(--radius)] bg-[var(--color-amber-soft)] px-4 py-3 text-sm font-bold text-[var(--color-ink)]"
          >
            {state.error}
          </p>
        ) : null}
        {state.changeCommitted && mode === "recovery" ? (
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
        {!state.changeCommitted ? (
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
