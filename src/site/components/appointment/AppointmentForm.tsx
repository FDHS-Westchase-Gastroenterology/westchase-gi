"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Check, MessageSquare, Phone } from "@/design/icons";
import { Button } from "@/design/ui/button";
import { buttonVariants } from "@/design/ui/button-variants";
import { Field, FieldControl, FieldDescription, FieldError, FieldLabel } from "@/design/ui/field";
import { Input } from "@/design/ui/input";
import { Textarea } from "@/design/ui/textarea";
import { site } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";
import {
  HONEYPOT_FIELD,
  INTAKE_API,
  INTAKE_NOJS_ACTION,
  REQUEST_FIELD_LIMITS,
  intakeResponseSchema,
} from "@/domains/requests/contract/intake";
import type { IntakeResponse } from "@/domains/requests/contract/intake";
import { isMailbox } from "@/platform/text/mailbox";
import type { Dictionary } from "@/site/localization/i18n";
import { trackFormEvent, useFormViewTelemetry } from "@/site/telemetry/telemetry-client";

interface AppointmentFormProps {
  locale: Locale;
  dict: Dictionary;
}

interface FieldErrors {
  name?: string;
  phone?: string;
  email?: string;
}

// Idle: form ready · submitting: POST in flight · success: durable acceptance
// Confirmed by the server · failure: the server refused or could not save ·
// Unknown: no readable response came back, so the truth is unknowable here.
type Status = "idle" | "submitting" | "success" | "failure" | "unknown";

const FETCH_TIMEOUT_MS = 20_000;

/* The native element in ui/input's paint: the form posts without
   JavaScript, and a phone's own picker serves patients better than a
   scripted list. */
const SELECT = [
  "min-h-11 w-full min-w-0 rounded-sm border-[1.5px] border-line-2 bg-white px-4 py-3",
  "text-base text-ink outline-none transition-[border-color,box-shadow] duration-200 ease-[ease]",
  "focus-visible:border-teal-ink focus-visible:ring-3 focus-visible:ring-teal/25",
].join(" ");

function requireKnownIntakeStatus(response: Response) {
  switch (response.status) {
    case 200:
    case 201:
    case 400:
    case 429:
    case 503:
      return;
    default:
      throw new Error("Unexpected intake response status");
  }
}

/** Call/text recovery pair used by both the success card and problem alert. */
function ContactActions({ dict }: Readonly<{ dict: Dictionary }>) {
  return (
    <>
      <a href={site.phone.href} data-slot="button" className={buttonVariants()}>
        <Phone className="h-4 w-4" /> {dict.common.callUs}
      </a>
      <a
        href={site.textLine.href}
        data-slot="button"
        className={buttonVariants({ variant: "outline" })}
      >
        <MessageSquare className="h-4 w-4" /> {dict.common.textUs}
      </a>
    </>
  );
}

function SuccessCard({
  dict,
  cardRef,
}: Readonly<{
  dict: Dictionary;
  cardRef: React.RefObject<HTMLDivElement | null>;
}>) {
  const f = dict.appointment.form;
  return (
    <div
      ref={cardRef}
      role="status"
      aria-live="polite"
      tabIndex={-1}
      className="card flex flex-col items-center p-8 text-center outline-none sm:p-12"
    >
      <span className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-[var(--color-mint)] text-[var(--color-teal-ink)]">
        <Check className="h-7 w-7" />
      </span>
      <h2 className="h3 mt-5">{f.doneHeading}</h2>
      <p className="mt-3 max-w-md text-[var(--color-body)]">{f.doneBody}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <ContactActions dict={dict} />
      </div>
    </div>
  );
}

interface ProblemAlertProps {
  dict: Dictionary;
  status: "failure" | "unknown";
  alertRef: React.RefObject<HTMLDivElement | null>;
}

function ProblemAlert({ dict, status, alertRef }: Readonly<ProblemAlertProps>) {
  const f = dict.appointment.form;
  return (
    <div
      ref={alertRef}
      role="alert"
      tabIndex={-1}
      className="mb-6 rounded-[var(--radius-sm)] border border-[var(--color-amber-deep)] bg-[var(--color-amber-soft)] p-5 outline-none"
    >
      <h2 className="text-[1.05rem] font-black text-[var(--color-ink)]">
        {status === "unknown" ? f.unknownHeading : f.failHeading}
      </h2>
      <p className="mt-2 text-[0.95rem] text-[var(--color-ink)]">
        {status === "unknown" ? f.unknownBody : f.failBody}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <ContactActions dict={dict} />
      </div>
    </div>
  );
}

function formText(data: FormData, name: string): string {
  const value = data.get(name);
  if (value instanceof File || value === null) return "";
  return value;
}

function localFieldErrors(
  f: Readonly<Dictionary["appointment"]["form"]>,
  data: FormData,
): FieldErrors {
  const next: FieldErrors = {};
  const name = formText(data, "name").trim();
  const phone = formText(data, "phone").trim();
  const email = formText(data, "email").trim();

  if (name === "") next.name = f.errName;
  if (phone === "" || phone.replace(/\D/g, "").length < 10) next.phone = f.errPhone;
  // Email is optional — many patients have none; phone is the callback
  // Channel. Validate the format only when something was entered.
  if (email !== "" && !isMailbox(email)) next.email = f.errEmail;
  return next;
}

function serverFieldErrors(
  f: Readonly<Dictionary["appointment"]["form"]>,
  fieldErrors: Readonly<Record<string, string>>,
): FieldErrors {
  const next: FieldErrors = {};
  if ("name" in fieldErrors) next.name = f.errName;
  if ("phone" in fieldErrors) next.phone = f.errPhone;
  if ("email" in fieldErrors) next.email = f.errEmail;
  return next;
}

function AppointmentFields({
  f,
  locale,
  errors,
}: Readonly<{
  f: Dictionary["appointment"]["form"];
  locale: Locale;
  errors: Readonly<FieldErrors>;
}>) {
  const hasNameError = errors.name !== undefined && errors.name !== "";
  const hasPhoneError = errors.phone !== undefined && errors.phone !== "";
  const hasEmailError = errors.email !== undefined && errors.email !== "";

  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field className="sm:col-span-2">
        <FieldLabel htmlFor="name">
          {f.name}{" "}
          <span aria-hidden="true" className="text-[var(--color-amber-deep)]">
            *
          </span>
        </FieldLabel>
        <Input
          id="name"
          name="name"
          type="text"
          autoComplete="name"
          required
          maxLength={REQUEST_FIELD_LIMITS.name}
          aria-invalid={hasNameError ? "true" : undefined}
          aria-describedby={hasNameError ? "err-name" : undefined}
        />
        {hasNameError && <FieldError id="err-name">{errors.name}</FieldError>}
      </Field>
      <Field>
        <FieldLabel htmlFor="phone">
          {f.phone}{" "}
          <span aria-hidden="true" className="text-[var(--color-amber-deep)]">
            *
          </span>
        </FieldLabel>
        <Input
          id="phone"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          required
          maxLength={REQUEST_FIELD_LIMITS.phone}
          aria-invalid={hasPhoneError ? "true" : undefined}
          aria-describedby={hasPhoneError ? "err-phone" : undefined}
        />
        {hasPhoneError && <FieldError id="err-phone">{errors.phone}</FieldError>}
      </Field>
      <Field>
        <FieldLabel htmlFor="email">
          {f.email}{" "}
          <span className="font-semibold text-[var(--color-muted-ink)]">{f.emailOptional}</span>
        </FieldLabel>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          maxLength={REQUEST_FIELD_LIMITS.email}
          aria-invalid={hasEmailError ? "true" : undefined}
          aria-describedby={hasEmailError ? "err-email" : undefined}
        />
        {hasEmailError && <FieldError id="err-email">{errors.email}</FieldError>}
      </Field>
      <Field>
        <FieldLabel htmlFor="location">{f.location}</FieldLabel>
        <FieldControl
          render={<select />}
          id="location"
          name="location"
          defaultValue="any"
          className={SELECT}
        >
          <option value="any">{f.locationAny}</option>
          {site.locations.map((loc) => (
            <option key={loc.id} value={loc.id}>
              {loc.name[locale]}
            </option>
          ))}
        </FieldControl>
      </Field>
      <Field>
        <FieldLabel htmlFor="time">{f.time}</FieldLabel>
        <FieldControl
          render={<select />}
          id="time"
          name="time"
          defaultValue="any"
          className={SELECT}
        >
          <option value="any">{f.timeAny}</option>
          <option value="morning">{f.timeMorning}</option>
          <option value="afternoon">{f.timeAfternoon}</option>
        </FieldControl>
      </Field>
      <Field className="sm:col-span-2">
        <FieldLabel htmlFor="message">{f.message}</FieldLabel>
        <Textarea
          id="message"
          name="message"
          rows={4}
          maxLength={REQUEST_FIELD_LIMITS.message}
          aria-describedby="hint-message"
          className="min-h-28"
        />
        <FieldDescription id="hint-message">{f.messageHint}</FieldDescription>
      </Field>
    </div>
  );
}

export function AppointmentForm({ locale, dict }: Readonly<AppointmentFormProps>) {
  const f = dict.appointment.form;
  const pathname = usePathname();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [status, setStatus] = useState<Status>("idle");
  const alertRef = useRef<HTMLDivElement>(null);
  const successRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const submittingRef = useRef(false);

  // Testability marker: E2E waits for hydration before driving the JS path
  // (a pre-hydration click legitimately takes the native no-JS fallback).
  // Direct DOM write — no state, no extra render.
  useEffect(() => {
    formRef.current?.setAttribute("data-hydrated", "true");
  }, []);

  useFormViewTelemetry(formRef, locale);
  // Outcome focus lands after the committing render, never in a rAF race:
  // Success, failure, and unknown all move focus to their announcement (F5,
  // S7). Effects run post-commit, so the target exists by focus time.
  useEffect(() => {
    if (status === "failure" || status === "unknown") {
      alertRef.current?.focus();
    } else if (status === "success") {
      successRef.current?.focus();
    }
  }, [status]);

  function showProblem(state: "failure" | "unknown") {
    submittingRef.current = false;
    setStatus(state);
  }

  async function handleSubmit(e: { preventDefault(): void; currentTarget: HTMLFormElement }) {
    e.preventDefault();
    if (submittingRef.current) return;

    const form = e.currentTarget;
    const data = new FormData(form);

    const next = localFieldErrors(f, data);
    setErrors(next);
    if (Object.keys(next).length > 0) {
      const first = form.querySelector<HTMLElement>('[aria-invalid="true"]');
      first?.focus();
      return;
    }

    submittingRef.current = true;
    setStatus("submitting");
    trackFormEvent("form_submit", pathname, locale);

    const message = formText(data, "message").trim();
    const location = formText(data, "location");
    const time = formText(data, "time");
    const payload = {
      name: formText(data, "name").trim(),
      phone: formText(data, "phone").trim(),
      email: formText(data, "email").trim(),
      location: location !== "" ? location : "any",
      time: time !== "" ? time : "any",
      message: message !== "" ? message : undefined,
      locale,
      sourcePath: pathname !== "" ? pathname : `/${locale}/appointment`,
      [HONEYPOT_FIELD]: formText(data, HONEYPOT_FIELD),
    };

    let wasThrottled = false;
    let body: IntakeResponse;
    try {
      const res = await fetch(INTAKE_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      wasThrottled = res.status === 429;
      requireKnownIntakeStatus(res);
      const parsed = intakeResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        trackFormEvent("form_unknown", pathname, locale);
        showProblem("unknown");
        return;
      }
      body = parsed.data;
      if (res.ok !== body.ok) {
        trackFormEvent("form_unknown", pathname, locale);
        showProblem("unknown");
        return;
      }
    } catch {
      // Timed out or no readable response: the request may or may not have
      // Landed. Only the honest "please confirm with us" state is truthful.
      trackFormEvent("form_unknown", pathname, locale);
      showProblem("unknown");
      return;
    }

    if (body.ok) {
      trackFormEvent("form_success", pathname, locale);
      // Focus moves to the success card via the status effect, matching the
      // Failure/unknown behavior (F5).
      setStatus("success");
      return;
    }

    if (body.code === "validation" && body.fieldErrors) {
      const mapped = serverFieldErrors(f, body.fieldErrors);
      setErrors(mapped);
      submittingRef.current = false;
      setStatus("idle");
      requestAnimationFrame(() => {
        form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      });
      return;
    }

    // A throttle stays unnamed to the patient (no abuse intelligence), but
    // It is a distinct count from a queue failure.
    trackFormEvent(wasThrottled ? "form_throttled" : "form_failure", pathname, locale);
    showProblem("failure");
  }

  if (status === "success") {
    return <SuccessCard dict={dict} cardRef={successRef} />;
  }

  return (
    <form
      method="post"
      action={INTAKE_NOJS_ACTION}
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      noValidate
      ref={formRef}
      className="card relative p-6 sm:p-9"
    >
      {(status === "failure" || status === "unknown") && (
        <ProblemAlert dict={dict} status={status} alertRef={alertRef} />
      )}
      <p className="mb-6 rounded-[var(--radius-sm)] bg-[var(--color-mint)] px-4 py-3 text-[0.95rem] font-semibold text-[var(--color-ink)]">
        {dict.appointment.phiWarning}
      </p>
      {/* State the no-JS route needs: locale + origin path, rendered into the
          document so the native POST works before (or without) hydration. */}
      <input type="hidden" name="locale" value={locale} />
      <input
        type="hidden"
        name="sourcePath"
        value={pathname !== "" ? pathname : `/${locale}/appointment`}
      />
      {/* Honeypot: humans never see or fill this; bots that do are dropped
          server-side with a success-shaped reply. Not display:none — some
          crawlers skip fully hidden fields. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute h-0 w-0 overflow-hidden opacity-0"
      >
        <label htmlFor={HONEYPOT_FIELD}>Company</label>
        <input
          id={HONEYPOT_FIELD}
          name={HONEYPOT_FIELD}
          type="text"
          tabIndex={-1}
          autoComplete="off"
        />
      </div>
      {/* The fields lock while submission is in flight, not just the button:
          an edit mid-flight would let the patient believe the later value
          was sent when only the earlier one was (F11d). `contents` keeps the
          fieldset layout-transparent. */}
      <fieldset className="contents" disabled={status === "submitting"}>
        <AppointmentFields f={f} locale={locale} errors={errors} />
      </fieldset>
      <Button
        type="submit"
        variant="amber"
        size="lg"
        disabled={status === "submitting"}
        className="mt-7 w-full disabled:opacity-70 sm:w-auto"
      >
        {status === "submitting" ? f.submitting : f.submit}
      </Button>
    </form>
  );
}
