"use client";

import { cn } from "cn";
import type { ReactNode } from "react";

import type { FormLocale } from "@/domains/practice/external-forms";

import { checkedValues } from "./fields";
import type { ChoiceFieldSpec, Copy, FieldSpec, SelectFieldSpec, TextFieldSpec } from "./fields";
import { controlId } from "./use-demo-form";
import type { DemoForm } from "./use-demo-form";

const CHOOSE: Copy = { en: "Choose one", es: "Elija una opción" };
const OPTIONAL: Copy = { en: "(optional)", es: "(opcional)" };

const CONTROL = cn(
  "mt-1.5 block min-h-11 w-full min-w-0 rounded-sm border-[1.5px] border-line-3 bg-white px-3.5 py-2.5",
  "text-base text-ink outline-none",
  "focus-visible:border-teal-ink focus-visible:ring-3 focus-visible:ring-teal/25",
  "aria-invalid:border-destructive",
);
const CHOICE = "size-5 flex-none accent-navy";
const LABEL = "text-[0.95rem] leading-snug font-bold text-ink";

const INPUT_TYPES = {
  text: "text",
  zip: "text",
  tel: "tel",
  email: "email",
  date: "date",
} as const;

interface DemoFieldProps<Field extends FieldSpec = FieldSpec> {
  field: Field;
  form: DemoForm;
  lang: FormLocale;
}

/** The ids of the hint and the problem, for the control they describe. */
function describedBy({ field, form }: Readonly<DemoFieldProps>): string | undefined {
  const id = controlId(field.id);
  const ids = [
    field.hint === undefined ? null : `${id}-hint`,
    form.problems[field.id] === undefined ? null : `${id}-problem`,
  ].filter((part) => part !== null);
  return ids.length === 0 ? undefined : ids.join(" ");
}

function LabelText({ field, lang }: Readonly<{ field: FieldSpec; lang: FormLocale }>) {
  return (
    <>
      {field.label[lang]}
      {field.required === true ? null : (
        <span className="font-normal text-muted-ink"> {OPTIONAL[lang]}</span>
      )}
    </>
  );
}

function Notes({ field, form, lang }: Readonly<DemoFieldProps>) {
  const problem = form.problems[field.id];
  const id = controlId(field.id);
  return (
    <>
      {field.hint === undefined ? null : (
        <p id={`${id}-hint`} className="mt-1.5 text-[0.88rem] leading-snug text-muted-ink">
          {field.hint[lang]}
        </p>
      )}
      {problem === undefined ? null : (
        <p id={`${id}-problem`} className="mt-1.5 text-[0.9rem] font-bold text-destructive">
          {problem[lang]}
        </p>
      )}
    </>
  );
}

function TextControl({ field, form, lang }: Readonly<DemoFieldProps<TextFieldSpec>>) {
  const shared = {
    id: controlId(field.id),
    value: form.answers[field.id] ?? "",
    autoComplete: "off",
    "aria-required": field.required,
    "aria-invalid": form.problems[field.id] !== undefined,
    "aria-describedby": describedBy({ field, form, lang }),
  };
  if (field.kind === "textarea") {
    return (
      <textarea
        {...shared}
        rows={3}
        className={CONTROL}
        onChange={(event) => {
          form.setAnswer(field.id, event.target.value);
        }}
      />
    );
  }
  return (
    <input
      {...shared}
      type={INPUT_TYPES[field.kind]}
      inputMode={field.kind === "zip" ? "numeric" : undefined}
      className={CONTROL}
      onChange={(event) => {
        form.setAnswer(field.id, event.target.value);
      }}
    />
  );
}

function SelectControl({ field, form, lang }: Readonly<DemoFieldProps<SelectFieldSpec>>) {
  return (
    <select
      id={controlId(field.id)}
      aria-labelledby={`${controlId(field.id)}-label`}
      value={form.answers[field.id] ?? ""}
      autoComplete="off"
      aria-required={field.required}
      aria-invalid={form.problems[field.id] !== undefined}
      aria-describedby={describedBy({ field, form, lang })}
      className={CONTROL}
      onChange={(event) => {
        form.setAnswer(field.id, event.target.value);
      }}
    >
      <option value="">{CHOOSE[lang]}</option>
      {field.options.map(({ value, label }) => (
        <option key={value} value={value}>
          {label[lang]}
        </option>
      ))}
    </select>
  );
}

function ChoiceGroup({ field, form, lang }: Readonly<DemoFieldProps<ChoiceFieldSpec>>) {
  const id = controlId(field.id);
  const chosen = checkedValues(form.answers[field.id]);
  const isMany = field.kind === "checks";
  return (
    <fieldset aria-describedby={describedBy({ field, form, lang })} className="min-w-0">
      <legend className={LABEL}>
        <LabelText field={field} lang={lang} />
      </legend>
      <div className={cn("mt-2 grid gap-2", isMany ? "sm:grid-cols-2" : "sm:grid-cols-3")}>
        {field.options.map(({ value, label }, index) => (
          <label
            key={value}
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm border border-line-2 bg-white px-3.5 py-2.5 text-[0.95rem] leading-snug has-checked:border-navy has-checked:bg-mint"
          >
            <input
              id={index === 0 ? id : undefined}
              type={isMany ? "checkbox" : "radio"}
              name={id}
              value={value}
              checked={chosen.has(value)}
              className={CHOICE}
              onChange={(event) => {
                if (!isMany) {
                  form.setAnswer(field.id, value);
                  return;
                }
                const others = [...chosen].filter((other) => other !== value);
                form.setAnswer(
                  field.id,
                  (event.target.checked ? [...others, value] : others).join(","),
                );
              }}
            />
            {label[lang]}
          </label>
        ))}
      </div>
      <Notes field={field} form={form} lang={lang} />
    </fieldset>
  );
}

/** One checkbox the patient must tick, with `children` as what they agree to. */
export function ConfirmField({
  field,
  form,
  lang,
  children,
}: Readonly<DemoFieldProps & { children: ReactNode }>) {
  return (
    <div>
      <label className="flex cursor-pointer items-start gap-3 text-[0.95rem] leading-snug text-ink">
        <input
          id={controlId(field.id)}
          type="checkbox"
          checked={form.answers[field.id] === "yes"}
          aria-required={field.required}
          aria-invalid={form.problems[field.id] !== undefined}
          aria-describedby={describedBy({ field, form, lang })}
          className={cn(CHOICE, "mt-0.5")}
          onChange={(event) => {
            form.setAnswer(field.id, event.target.checked ? "yes" : "");
          }}
        />
        <span>{children}</span>
      </label>
      <Notes field={field} form={form} lang={lang} />
    </div>
  );
}

/** One question of a simulated form, on native controls. */
function DemoField({ field, form, lang }: Readonly<DemoFieldProps>) {
  if (field.kind === "confirm") {
    return (
      <ConfirmField field={field} form={form} lang={lang}>
        {field.label[lang]}
      </ConfirmField>
    );
  }
  if (field.kind === "radio" || field.kind === "checks") {
    return <ChoiceGroup field={field} form={form} lang={lang} />;
  }
  return (
    <div className="min-w-0">
      <label id={`${controlId(field.id)}-label`} htmlFor={controlId(field.id)} className={LABEL}>
        <LabelText field={field} lang={lang} />
      </label>
      {field.kind === "select" ? (
        <SelectControl field={field} form={form} lang={lang} />
      ) : (
        <TextControl field={field} form={form} lang={lang} />
      )}
      <Notes field={field} form={form} lang={lang} />
    </div>
  );
}

/** A section's questions, two to a row where they are short. */
export function DemoFields({
  fields,
  form,
  lang,
}: Readonly<{ fields: readonly FieldSpec[]; form: DemoForm; lang: FormLocale }>) {
  return (
    <div className="grid gap-x-5 gap-y-6 sm:grid-cols-2">
      {fields.map((field) => (
        <div key={field.id} className={field.half === true ? "min-w-0" : "min-w-0 sm:col-span-2"}>
          <DemoField field={field} form={form} lang={lang} />
        </div>
      ))}
    </div>
  );
}
