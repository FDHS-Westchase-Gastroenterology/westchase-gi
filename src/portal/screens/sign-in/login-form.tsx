"use client";

import { useActionState, useState } from "react";

import { Button, PlainButton } from "@/design/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/design/ui/field";
import { Input } from "@/design/ui/input";
import {
  PasswordInput,
  PasswordInputControl,
  PasswordInputToggle,
} from "@/design/ui/password-input";
import { loginAction } from "@/domains/staff/sign-in-actions";

import { ResetRequestForm } from "./reset-request-form";

/* A single 8ms tick on press, where the platform offers one (Android
   Chrome; iOS Safari has no Vibration API and simply skips it). Haptics
   are not motion, so prefers-reduced-motion does not gate this. */
function pressTick() {
  if ("vibrate" in navigator) {
    navigator.vibrate(8);
  }
}

export function LoginForm({
  allowPreviewAlias,
}: Readonly<{
  allowPreviewAlias: boolean;
}>) {
  const [mode, setMode] = useState<"sign-in" | "recovery">("sign-in");
  const [email, setEmail] = useState("");
  const [state, formAction, pending] = useActionState(loginAction, null);
  const hasError = state !== null;
  const identifierField = allowPreviewAlias
    ? ({ label: "Email or username", type: "text", inputMode: undefined } as const)
    : ({ label: "Email", type: "email", inputMode: "email" } as const);

  if (mode === "recovery") {
    return (
      <ResetRequestForm
        inline
        initialEmail={email}
        onEmailChange={setEmail}
        onBack={() => {
          setMode("sign-in");
        }}
      />
    );
  }

  return (
    <form action={formAction} className="mt-7">
      <FieldGroup>
        <Field name="email" invalid={hasError} disabled={pending}>
          <FieldLabel>{identifierField.label}</FieldLabel>
          <Input
            type={identifierField.type}
            inputMode={identifierField.inputMode}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={254}
            value={email}
            onValueChange={setEmail}
          />
        </Field>

        <Field name="password" invalid={hasError} disabled={pending}>
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <FieldLabel>Password</FieldLabel>
            <PlainButton
              onClick={() => {
                setMode("recovery");
              }}
              className="-mx-2 inline-flex min-h-11 shrink-0 items-center justify-center rounded-[var(--radius)] px-2 py-2 text-sm font-bold text-[var(--color-teal-ink)] underline underline-offset-2 transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] active:bg-[var(--color-teal-ink)]/14 motion-reduce:transition-none motion-reduce:active:scale-100 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--color-teal-ink)]/8"
            >
              Forgot password?
            </PlainButton>
          </div>
          <PasswordInput autoComplete="current-password" required>
            <PasswordInputControl />
            <PasswordInputToggle />
          </PasswordInput>
          {hasError ? (
            <FieldError className="mt-3 rounded-[var(--radius)] bg-[var(--color-amber-soft)] px-4 py-3 text-sm font-bold text-[var(--color-ink)]">
              {state.error}
            </FieldError>
          ) : null}
        </Field>

        {/* The submit wears the `commit` motion temperament: a firm, deep
            press, a fast snap on release, and — once the action commits —
            a held state (data-pending) the button keeps until the server
            answers, at full opacity so it holds its weight instead of
            fading toward inert. On touch, one short haptic tick lands with
            the press; the label swap below is now a supporting detail. */}
        <Button
          type="submit"
          motion="commit"
          disabled={pending}
          data-pending={pending || undefined}
          onPointerDown={pressTick}
          className="min-h-11 w-full disabled:cursor-wait disabled:opacity-100"
        >
          {pending ? (
            <span key="pending" className="portal-submit-label">
              Signing in…
            </span>
          ) : (
            <span key="idle" className="portal-submit-label">
              Sign in
            </span>
          )}
        </Button>
      </FieldGroup>
    </form>
  );
}
