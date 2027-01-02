"use client";

import { useState } from "react";
import type { FocusEvent } from "react";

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
  const code = state !== null && !state.ok ? state.fieldErrors?.[field] : undefined;
  return code === undefined ? null : (VALIDATION_COPY.get(code) ?? FIELD_FALLBACK[field]);
}

interface FieldChecks {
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

  const errorOf = (field: CheckedField) =>
    own[field] ?? (own[field] === null ? null : serverErrorFor(field, state));
  const record = (field: CheckedField, value: string) => {
    const error = checkField(field, value);
    setChecks((current) => ({
      for: state,
      errors: { ...(current.for === state ? current.errors : NO_CHECKS), [field]: error },
    }));
  };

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
      const found: Partial<Record<CheckedField, string | null>> = {};
      for (const field of CHECKED_FIELDS) found[field] = checkField(field, draft[field]);
      const firstInvalid = CHECKED_FIELDS.find((field) => found[field] !== null);
      if (firstInvalid !== undefined) setChecks({ for: state, errors: found });
      return firstInvalid;
    },
  };
}

const leavingForExit = (event: FocusEvent<HTMLElement>) =>
  event.relatedTarget instanceof Element &&
  event.relatedTarget.closest("[data-request-exit]") !== null;

function RequestField({
  name,
  label,
  optional = false,
  hint = null,
  error,
  value,
  maxLength,
  readOnly,
  onValueChange,
  onCheck,
  type = "text",
  inputMode,
  autoFocus = false,
  multiline = false,
  placeholder,
}: Readonly<{
  name: string;
  label: string;
  optional?: boolean;
  hint?: string | null;
  error: string | null;
  value: string;
  maxLength: number;
  readOnly: boolean;
  onValueChange: (value: string) => void;
  onCheck: (value: string) => void;
  type?: "text" | "tel" | "email";
  inputMode?: "text" | "tel" | "email";
  autoFocus?: boolean;
  multiline?: boolean;
  placeholder?: string;
}>) {
  const shared = {
    maxLength,
    value,
    readOnly,
    onValueChange,
    onBlur: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (!leavingForExit(event)) onCheck(event.target.value);
    },
  };
  return (
    <Field name={name} invalid={error !== null} className="min-w-0">
      <FieldLabel>
        {label}
        {optional ? (
          <span className="text-[0.8125rem] font-normal text-muted-ink">Optional</span>
        ) : null}
      </FieldLabel>
      {multiline ? (
        <Textarea rows={3} placeholder={placeholder} className="min-h-24 resize-y" {...shared} />
      ) : (
        <Input
          type={type}
          inputMode={inputMode}
          autoComplete="off"
          // react-doctor-disable-next-line react-doctor/no-autofocus -- focus lands in the just-opened add-request dialog
          autoFocus={autoFocus}
          {...shared}
        />
      )}
      {hint === null && error === null ? null : (
        <div className="portal-request-field-note">
          {error === null ? (
            <FieldDescription key="hint" size="note">
              {hint}
            </FieldDescription>
          ) : (
            <FieldError key={error} size="note">
              <CircleAlert />
              {error}
            </FieldError>
          )}
        </div>
      )}
    </Field>
  );
}

function RequestChoiceField<Value extends string>({
  name,
  legend,
  options,
  value,
  readOnly,
  onValueChange,
}: Readonly<{
  name: string;
  legend: string;
  options: readonly SegmentedControlOption<Value>[];
  value: Value;
  readOnly: boolean;
  onValueChange: (value: Value) => void;
}>) {
  return (
    <FieldSet className="min-w-0 gap-2">
      <FieldLegend variant="label" className="mb-2">
        {legend}
      </FieldLegend>
      <SegmentedControl<Value>
        name={name}
        options={options}
        value={value}
        readOnly={readOnly}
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
  const checked = (field: CheckedField) => ({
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
  });

  return (
    <>
      <RequestField label="Patient name" autoFocus {...checked("name")} />
      <div className="grid gap-5 min-[30rem]:grid-cols-2 min-[30rem]:gap-4">
        <RequestField
          label="Phone"
          type="tel"
          inputMode="tel"
          hint="Include the area code."
          {...checked("phone")}
        />
        <RequestField label="Email" optional type="email" inputMode="email" {...checked("email")} />
      </div>
      <div className="grid gap-5 min-[30rem]:grid-cols-2 min-[30rem]:gap-4">
        <RequestChoiceField<RequestLocation>
          name="location"
          legend="Office"
          options={LOCATION_OPTIONS}
          value={REQUEST_LOCATIONS.find((value) => value === draft.location) ?? "any"}
          readOnly={readOnly}
          onValueChange={(location) => {
            onChange({ location });
          }}
        />
        <RequestChoiceField<RequestTime>
          name="time"
          legend="Time"
          options={TIME_OPTIONS}
          value={REQUEST_TIMES.find((value) => value === draft.time) ?? "any"}
          readOnly={readOnly}
          onValueChange={(time) => {
            onChange({ time });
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
      <RequestField
        label="Scheduling note"
        optional
        multiline
        placeholder="For example: referred by Dr. Smith; afternoons work best."
        {...checked("message")}
      />
    </>
  );
}
