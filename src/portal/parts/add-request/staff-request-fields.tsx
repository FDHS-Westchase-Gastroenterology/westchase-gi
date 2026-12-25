"use client";

import { useState } from "react";
import type { FocusEvent, ReactNode } from "react";

import { CircleAlert } from "@/design/icons";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/design/ui/field";
import { Input } from "@/design/ui/input";
import { SegmentedControl } from "@/design/ui/segmented-control";
import type { SegmentedControlOption } from "@/design/ui/segmented-control";
import { Textarea } from "@/design/ui/textarea";
import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import type { RequestLocation } from "@/domains/practice/request-locations";
import { LOCATION_CHOICES, TIME_CHOICES } from "@/domains/requests/contract/format";
import {
  REQUEST_FIELD_LIMITS,
  REQUEST_TIMES,
  staffRequestInputSchema,
} from "@/domains/requests/contract/intake";
import type {
  CreateStaffRequestResult,
  IntakeField,
  RequestTime,
  StaffRequestDraft,
} from "@/domains/requests/contract/intake";

/* The Add sheet's field parts and per-field validation. The server's schema
   (actions.ts) stays the authority; the sheet runs the same schema when a
   field loses focus so the fix appears before Add request is pressed, and
   each field keeps one note line under it for its hint or its fix. */

const FIELD_FALLBACK = {
  name: "Enter the patient’s name.",
  phone: "Enter all 10 digits, with the area code.",
  email: "Enter a valid email address or leave this blank.",
  location: "Choose an office.",
  time: "Choose a time.",
  message: "Keep the scheduling note under 2,000 characters.",
} as const satisfies Record<IntakeField, string>;

const VALIDATION_COPY = new Map<string, string>([
  ["name_required", FIELD_FALLBACK.name],
  ["name_too_long", "Keep the name under 120 characters."],
  ["phone_invalid", FIELD_FALLBACK.phone],
  ["phone_too_long", "Keep the phone number under 32 characters."],
  ["email_invalid", FIELD_FALLBACK.email],
  ["email_too_long", "Keep the email address under 254 characters."],
  ["message_too_long", FIELD_FALLBACK.message],
]);

const CHECKED_FIELDS = ["name", "phone", "email", "message"] as const;
type CheckedField = (typeof CHECKED_FIELDS)[number];
type CheckErrors = Readonly<Partial<Record<CheckedField, string | null>>>;

const oneFieldSchema = staffRequestInputSchema.partial();
const NO_CHECKS: CheckErrors = {};

function checkField(field: CheckedField, value: string): string | null {
  const result = oneFieldSchema.safeParse({ [field]: value });
  if (result.success) return null;
  const code = result.error.issues.find((issue) => issue.path[0] === field)?.message;
  return (code === undefined ? undefined : VALIDATION_COPY.get(code)) ?? FIELD_FALLBACK[field];
}

function serverErrorFor(
  field: IntakeField,
  state: Readonly<CreateStaffRequestResult> | null,
): string | null {
  if (state === null || state.ok) return null;
  const code = state.fieldErrors?.[field];
  if (code === undefined) return null;
  return VALIDATION_COPY.get(code) ?? FIELD_FALLBACK[field];
}

export interface FieldChecks {
  readonly errorOf: (field: CheckedField) => string | null;
  readonly checkOnBlur: (field: CheckedField, value: string) => void;
  readonly recheck: (field: CheckedField, value: string) => void;
  readonly checkAll: (draft: Readonly<StaffRequestDraft>) => CheckedField | undefined;
}

export function useFieldChecks(
  state: Readonly<CreateStaffRequestResult> | null,
  readOnly: boolean,
): FieldChecks {
  const [checks, setChecks] = useState<{
    readonly for: CreateStaffRequestResult | null;
    readonly errors: CheckErrors;
  }>(() => ({ for: state, errors: NO_CHECKS }));
  const own = checks.for === state ? checks.errors : NO_CHECKS;

  function errorOf(field: CheckedField): string | null {
    const error = own[field];
    return error === undefined ? serverErrorFor(field, state) : error;
  }

  function record(field: CheckedField, value: string) {
    const error = checkField(field, value);
    setChecks((current) => ({
      for: state,
      errors: { ...(current.for === state ? current.errors : NO_CHECKS), [field]: error },
    }));
  }

  return {
    errorOf,
    checkOnBlur(field, value) {
      if (readOnly || (value === "" && errorOf(field) === null)) return;
      record(field, value);
    },
    recheck(field, value) {
      if (errorOf(field) !== null) record(field, value);
    },
    checkAll(draft) {
      const found = {
        name: checkField("name", draft.name),
        phone: checkField("phone", draft.phone),
        email: checkField("email", draft.email),
        message: checkField("message", draft.message),
      } satisfies Record<CheckedField, string | null>;
      const firstInvalid = CHECKED_FIELDS.find((field) => found[field] !== null);
      if (firstInvalid !== undefined) setChecks({ for: state, errors: found });
      return firstInvalid;
    },
  };
}

function noteId(id: string, hint: string | null, error: string | null): string | undefined {
  if (error !== null) return `${id}-error`;
  return hint === null ? undefined : `${id}-hint`;
}

/** True when focus is leaving for the sheet's own way out: Cancel, or the
    discard question. A fix shown then would flash under a sheet that is
    closing, so the check waits for the next blur or the submit. */
function leavingForExit(event: FocusEvent<HTMLElement>): boolean {
  const next = event.relatedTarget;
  return next instanceof Element && next.closest("[data-request-exit]") !== null;
}

interface TextFieldProps {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly optional?: boolean;
  readonly hint?: string | null;
  readonly error: string | null;
  readonly value: string;
  readonly maxLength: number;
  readonly readOnly: boolean;
  readonly onValueChange: (value: string) => void;
  readonly onCheck: (value: string) => void;
}

function RequestFieldShell({
  id,
  label,
  optional = false,
  hint = null,
  error,
  children,
}: Readonly<{
  id: string;
  label: string;
  optional?: boolean;
  hint?: string | null;
  error: string | null;
  children: ReactNode;
}>) {
  return (
    <Field className="portal-request-field">
      <FieldLabel htmlFor={id}>
        {label}
        {optional ? <span className="portal-request-field-optional">Optional</span> : null}
      </FieldLabel>
      {children}
      {hint === null && error === null ? null : (
        <div className="portal-request-field-note">
          {error === null ? (
            <FieldDescription key="hint" id={`${id}-hint`} size="note">
              {hint}
            </FieldDescription>
          ) : (
            <FieldError key={error} id={`${id}-error`} size="note">
              <CircleAlert />
              {error}
            </FieldError>
          )}
        </div>
      )}
    </Field>
  );
}

function controlProps({
  id,
  name,
  hint = null,
  error,
  value,
  maxLength,
  readOnly,
  onValueChange,
  onCheck,
}: TextFieldProps) {
  return {
    id,
    name,
    maxLength,
    value,
    readOnly,
    onChange: (event: { target: { value: string } }) => {
      onValueChange(event.target.value);
    },
    onBlur: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (!leavingForExit(event)) onCheck(event.target.value);
    },
    "aria-invalid": error === null ? undefined : true,
    "aria-describedby": noteId(id, hint, error),
  };
}

function RequestTextField({
  type = "text",
  inputMode,
  autoFocus = false,
  ...props
}: TextFieldProps &
  Readonly<{
    type?: "text" | "tel" | "email";
    inputMode?: "text" | "tel" | "email";
    autoFocus?: boolean;
  }>) {
  return (
    <RequestFieldShell {...props}>
      <Input
        type={type}
        inputMode={inputMode}
        autoComplete="off"
        autoFocus={autoFocus}
        {...controlProps(props)}
      />
    </RequestFieldShell>
  );
}

function RequestNoteField({
  placeholder,
  ...props
}: TextFieldProps & Readonly<{ placeholder: string }>) {
  return (
    <RequestFieldShell {...props} optional>
      <Textarea
        rows={3}
        placeholder={placeholder}
        className="min-h-24 resize-y"
        {...controlProps(props)}
      />
    </RequestFieldShell>
  );
}

function RequestChoiceField<Value extends string>({
  id,
  name,
  legend,
  options,
  value,
  readOnly,
  onValueChange,
}: Readonly<{
  id: string;
  name: string;
  legend: string;
  options: readonly SegmentedControlOption<Value>[];
  value: Value;
  readOnly: boolean;
  onValueChange: (value: Value) => void;
}>) {
  return (
    <FieldSet className="portal-request-field gap-2">
      <FieldLegend id={`${id}-legend`} variant="label" className="mb-2">
        {legend}
      </FieldLegend>
      <SegmentedControl<Value>
        id={id}
        name={name}
        options={options}
        value={value}
        readOnly={readOnly}
        aria-labelledby={`${id}-legend`}
        onValueChange={onValueChange}
      />
    </FieldSet>
  );
}

const LOCATION_OPTIONS = REQUEST_LOCATIONS.map((value) => ({
  value,
  label: LOCATION_CHOICES[value],
}));
const TIME_OPTIONS = REQUEST_TIMES.map((value) => ({ value, label: TIME_CHOICES[value] }));

/** The request's fields, in the order staff hear them on a call. */
export function StaffRequestFields({
  draft,
  readOnly,
  checks,
  onChange,
}: Readonly<{
  draft: StaffRequestDraft;
  readOnly: boolean;
  checks: FieldChecks;
  onChange: (patch: Readonly<Partial<StaffRequestDraft>>) => void;
}>) {
  function checked(field: CheckedField) {
    return {
      name: field,
      error: checks.errorOf(field),
      value: draft[field],
      maxLength: REQUEST_FIELD_LIMITS[field],
      readOnly,
      onValueChange(value: string) {
        onChange({ [field]: value });
        checks.recheck(field, value);
      },
      onCheck(value: string) {
        checks.checkOnBlur(field, value);
      },
    };
  }

  return (
    <>
      <RequestTextField
        id="staff-request-name"
        label="Patient name"
        autoFocus
        {...checked("name")}
      />

      <div className="portal-request-form-pair">
        <RequestTextField
          id="staff-request-phone"
          label="Phone"
          type="tel"
          inputMode="tel"
          hint="Include the area code."
          {...checked("phone")}
        />
        <RequestTextField
          id="staff-request-email"
          label="Email"
          optional
          type="email"
          inputMode="email"
          {...checked("email")}
        />
      </div>

      <div className="portal-request-form-pair">
        <RequestChoiceField<RequestLocation>
          id="staff-request-location"
          name="location"
          legend="Office"
          options={LOCATION_OPTIONS}
          value={REQUEST_LOCATIONS.find((value) => value === draft.location) ?? "any"}
          readOnly={readOnly}
          onValueChange={(value) => {
            onChange({ location: value });
          }}
        />
        <RequestChoiceField<RequestTime>
          id="staff-request-time"
          name="time"
          legend="Time"
          options={TIME_OPTIONS}
          value={REQUEST_TIMES.find((value) => value === draft.time) ?? "any"}
          readOnly={readOnly}
          onValueChange={(value) => {
            onChange({ time: value });
          }}
        />
      </div>

      <div className="portal-request-form-boundary">
        <strong>Keep this to scheduling.</strong>
        <p>
          Do not enter symptoms, diagnoses, medications, or other medical details. Put those in the
          clinical record instead.
        </p>
      </div>

      <RequestNoteField
        id="staff-request-message"
        label="Scheduling note"
        placeholder="For example: referred by Dr. Smith; afternoons work best."
        {...checked("message")}
      />
    </>
  );
}
