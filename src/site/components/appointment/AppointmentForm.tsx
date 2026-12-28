"use client";

import { usePathname, useRouter } from "next/navigation";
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
  INTAKE_NOJS_ACTION,
  REQUEST_FIELD_LIMITS,
  SUBMISSION_FIELD,
} from "@/domains/requests/contract/intake";
import { isMailbox } from "@/platform/text/mailbox";
import type { Dictionary } from "@/site/localization/i18n";
import { trackFormEvent, useFormViewTelemetry } from "@/site/telemetry/telemetry-client";

import { sendRequest } from "./send-request";
import type { SendOutcome } from "./send-request";

interface AppointmentFormProps {
  locale: Locale;
  dict: Dictionary;
  /** Which form this is. The server made it for this visit, and saves it once. */
  submission: string | null;
}

/** The fields that can be refused, in the order they are read. */
const CHECKED_FIELDS = ["name", "phone", "email"] as const;

type FieldErrors = Partial<Record<(typeof CHECKED_FIELDS)[number], string>>;

/** Why a send did not end well, as the alert explains it. */
type Problem = "conflict" | "expired" | "failure" | "unclear" | "unknown";
type Status = Problem | "idle" | "submitting" | "success";

const isProblem = (status: Status): status is Problem =>
  status !== "idle" && status !== "submitting" && status !== "success";

/** What the alert says, and what is counted, for each way a send can go wrong. */
const PROBLEMS = {
  conflict: ["conflict", "form_failure"],
  expired: ["expired", "form_failure"],
  failed: ["failure", "form_failure"],
  // A throttle stays unnamed to the patient, but is counted apart from a failure to save.
  throttled: ["failure", "form_throttled"],
  unknown: ["unknown", "form_unknown"],
} as const satisfies Record<
  Exclude<SendOutcome["kind"], "invalid" | "saved">,
  readonly [Problem, Parameters<typeof trackFormEvent>[0]]
>;

/* The native element in ui/input's paint: the form posts without
   JavaScript, and a phone's own picker serves patients better than a
   scripted list. */
const SELECT = [
  "min-h-11 w-full min-w-0 rounded-sm border-[1.5px] border-line-2 bg-white px-4 py-3",
  "text-base text-ink outline-none transition-[border-color,box-shadow] duration-200 ease-[ease]",
  "focus-visible:border-teal-ink focus-visible:ring-3 focus-visible:ring-teal/25",
].join(" ");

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
  problem: Problem;
  alertRef: React.RefObject<HTMLDivElement | null>;
}

function problemText(dict: Readonly<Dictionary>, problem: Problem) {
  const f = dict.appointment.form;
  switch (problem) {
    case "conflict":
      return [f.conflictHeading, f.conflictBody];
    case "expired":
      return [f.expiredHeading, f.expiredBody];
    // Sending this form again can no longer find out, so only the office can.
    case "unclear":
      return [f.unknownHeading, dict.requestReceipt.unknownBody];
    case "unknown":
      return [f.unknownHeading, f.unknownBody];
    case "failure":
    default:
      return [f.failHeading, f.failBody];
  }
}

function ProblemAlert({ dict, problem, alertRef }: Readonly<ProblemAlertProps>) {
  const [heading, body] = problemText(dict, problem);
  return (
    <div
      ref={alertRef}
      role="alert"
      tabIndex={-1}
      className="mb-6 rounded-[var(--radius-sm)] border border-[var(--color-amber-deep)] bg-[var(--color-amber-soft)] p-5 outline-none"
    >
      <h2 className="text-[1.05rem] font-black text-[var(--color-ink)]">{heading}</h2>
      <p className="mt-2 text-[0.95rem] text-[var(--color-ink)]">{body}</p>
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
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field className="sm:col-span-2" invalid={errors.name !== undefined}>
        <FieldLabel>
          {f.name}{" "}
          <span aria-hidden="true" className="text-[var(--color-amber-deep)]">
            *
          </span>
        </FieldLabel>
        <Input
          name="name"
          type="text"
          autoComplete="name"
          required
          maxLength={REQUEST_FIELD_LIMITS.name}
        />
        {errors.name === undefined ? null : <FieldError>{errors.name}</FieldError>}
      </Field>
      <Field invalid={errors.phone !== undefined}>
        <FieldLabel>
          {f.phone}{" "}
          <span aria-hidden="true" className="text-[var(--color-amber-deep)]">
            *
          </span>
        </FieldLabel>
        <Input
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          required
          maxLength={REQUEST_FIELD_LIMITS.phone}
        />
        {errors.phone === undefined ? null : <FieldError>{errors.phone}</FieldError>}
      </Field>
      <Field invalid={errors.email !== undefined}>
        <FieldLabel>
          {f.email}{" "}
          <span className="font-semibold text-[var(--color-muted-ink)]">{f.emailOptional}</span>
        </FieldLabel>
        <Input
          name="email"
          type="email"
          autoComplete="email"
          maxLength={REQUEST_FIELD_LIMITS.email}
        />
        {errors.email === undefined ? null : <FieldError>{errors.email}</FieldError>}
      </Field>
      <Field>
        <FieldLabel>{f.location}</FieldLabel>
        <FieldControl render={<select />} name="location" defaultValue="any" className={SELECT}>
          <option value="any">{f.locationAny}</option>
          {site.locations.map((loc) => (
            <option key={loc.id} value={loc.id}>
              {loc.name[locale]}
            </option>
          ))}
        </FieldControl>
      </Field>
      <Field>
        <FieldLabel>{f.time}</FieldLabel>
        <FieldControl render={<select />} name="time" defaultValue="any" className={SELECT}>
          <option value="any">{f.timeAny}</option>
          <option value="morning">{f.timeMorning}</option>
          <option value="afternoon">{f.timeAfternoon}</option>
        </FieldControl>
      </Field>
      <Field className="sm:col-span-2">
        <FieldLabel>{f.message}</FieldLabel>
        <Textarea
          name="message"
          rows={4}
          maxLength={REQUEST_FIELD_LIMITS.message}
          className="min-h-28"
        />
        <FieldDescription>{f.messageHint}</FieldDescription>
      </Field>
    </div>
  );
}

function payloadOf(data: FormData, locale: Locale, pathname: string) {
  const chosen = (name: string) => {
    const value = formText(data, name);
    return value !== "" ? value : "any";
  };
  const message = formText(data, "message").trim();
  return {
    name: formText(data, "name").trim(),
    phone: formText(data, "phone").trim(),
    email: formText(data, "email").trim(),
    location: chosen("location"),
    time: chosen("time"),
    message: message !== "" ? message : undefined,
    locale,
    sourcePath: pathname !== "" ? pathname : `/${locale}/appointment`,
    [HONEYPOT_FIELD]: formText(data, HONEYPOT_FIELD),
    [SUBMISSION_FIELD]: formText(data, SUBMISSION_FIELD),
  };
}

export function AppointmentForm({ locale, dict, submission }: Readonly<AppointmentFormProps>) {
  const f = dict.appointment.form;
  const pathname = usePathname();
  const router = useRouter();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [status, setStatus] = useState<Status>("idle");
  const alertRef = useRef<HTMLDivElement>(null);
  const successRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const submittingRef = useRef(false);
  /** Whether an earlier try may have been saved without anyone hearing of it. */
  const unresolvedRef = useRef(false);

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
    if (isProblem(status)) {
      alertRef.current?.focus();
    } else if (status === "success") {
      successRef.current?.focus();
    }
  }, [status]);

  // A refused form puts focus on the first field to fix, the same way: after
  // The render that marks it, so its message is read along with it.
  useEffect(() => {
    const first = CHECKED_FIELDS.find((field) => errors[field] !== undefined);
    if (first === undefined) return;
    const control = formRef.current?.elements.namedItem(first);
    if (control instanceof HTMLElement) control.focus();
  }, [errors]);

  /** Says what became of a send. Focus follows through the effects above. */
  function settle(outcome: SendOutcome) {
    submittingRef.current = false;
    if (outcome.kind === "saved") {
      trackFormEvent("form_success", pathname, locale);
      setStatus("success");
      return;
    }
    if (outcome.kind === "invalid") {
      setErrors(serverFieldErrors(f, outcome.fieldErrors));
      setStatus("idle");
      return;
    }
    const [problem, event] = PROBLEMS[outcome.kind];
    trackFormEvent(event, pathname, locale);
    if (problem === "unknown") unresolvedRef.current = true;
    if (problem === "expired" && unresolvedRef.current) {
      setStatus("unclear");
      return;
    }
    setStatus(problem);
    // Nothing was saved under the old identity: the form gets a new one, and keeps what was typed.
    if (problem === "expired") router.refresh();
  }

  async function handleSubmit(e: { preventDefault(): void; currentTarget: HTMLFormElement }) {
    e.preventDefault();
    if (submittingRef.current) return;

    const data = new FormData(e.currentTarget);
    const next = localFieldErrors(f, data);
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    submittingRef.current = true;
    setStatus("submitting");
    trackFormEvent("form_submit", pathname, locale);
    settle(await sendRequest(payloadOf(data, locale, pathname)));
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
      {isProblem(status) && <ProblemAlert dict={dict} problem={status} alertRef={alertRef} />}
      <p className="mb-6 rounded-[var(--radius-sm)] bg-[var(--color-mint)] px-4 py-3 text-[0.95rem] font-semibold text-[var(--color-ink)]">
        {dict.appointment.phiWarning}
      </p>
      {/* State the no-JS route needs: which form this is, its locale and origin path, rendered
          into the document so the native POST works before (or without) hydration. */}
      <input type="hidden" name={SUBMISSION_FIELD} value={submission ?? ""} />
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
