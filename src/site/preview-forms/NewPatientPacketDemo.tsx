"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/design/ui/button";
import type { FormLocale } from "@/domains/practice/external-forms";

import { AnswerList } from "./AnswerList";
import { ConfirmField, DemoFields } from "./DemoField";
import { DemoReceipt } from "./DemoReceipt";
import { packetSections, samplePacket, visibleFields } from "./fields";
import { StaffInbox } from "./StaffInbox";
import { useDemoForm } from "./use-demo-form";
import { today } from "./validation";

const LAST_STEP = packetSections.length - 1;

const COPY = {
  en: {
    step: (current: number) => `Step ${current} of ${packetSections.length}`,
    fill: "Fill sample data",
    back: "Back",
    next: "Next",
    toReview: "Return to review",
    submit: "Submit packet",
    edit: "Edit",
    placeholder: "Clinic-approved legal wording required before live Hushforms publication.",
    acknowledge: "Placeholder: the patient acknowledges this document here.",
    receipt: "Packet received",
    notAppointment:
      "We received your registration paperwork. Submitting it does not schedule an appointment.",
    bring: "Please bring your photo ID and insurance card to your visit.",
    subject: "New Patient Packet",
  },
  es: {
    step: (current: number) => `Paso ${current} de ${packetSections.length}`,
    fill: "Llenar con datos de ejemplo",
    back: "Atrás",
    next: "Siguiente",
    toReview: "Volver a la revisión",
    submit: "Enviar paquete",
    edit: "Editar",
    placeholder:
      "Se requiere un texto legal aprobado por la clínica antes de publicar en Hushforms.",
    acknowledge: "Texto provisional: aquí el paciente confirma este documento.",
    receipt: "Paquete recibido",
    notAppointment: "Recibimos sus formularios de registro. Enviarlos no programa una cita.",
    bring: "Traiga a su visita una identificación con foto y su tarjeta del seguro.",
    subject: "Paquete de paciente nuevo",
  },
} as const;

/** The simulated registration packet, in five steps. It sends and stores nothing. */
export function NewPatientPacketDemo({ lang }: Readonly<{ lang: FormLocale }>) {
  const form = useDemoForm();
  const [step, setStep] = useState(0);
  const [isEditing, setIsEditing] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const t = COPY[lang];
  const section = packetSections[step];
  const isLast = step === LAST_STEP;

  /** Shows a step and puts focus on its heading, so a screen reader reads it. */
  function goTo(target: number, editing = false) {
    flushSync(() => {
      setStep(target);
      setIsEditing(editing);
    });
    headingRef.current?.focus();
  }

  if (submitted) {
    const { firstName = "", lastName = "" } = form.answers;
    return (
      <>
        <DemoReceipt
          heading={t.receipt}
          lang={lang}
          onReset={() => {
            form.replaceAnswers({});
            setStep(0);
            setIsEditing(false);
            setSubmitted(false);
          }}
        >
          <p>{t.notAppointment}</p>
          <p>{t.bring}</p>
        </DemoReceipt>
        <StaffInbox
          subject={`${t.subject} — ${firstName.trim()} ${lastName.trim()}`}
          sections={packetSections}
          answers={form.answers}
          lang={lang}
        />
      </>
    );
  }

  const fields = visibleFields(section, form.answers);
  return (
    <form
      noValidate
      autoComplete="off"
      className="card p-6 sm:p-8"
      onSubmit={form.submitTo(fields, () => {
        if (isLast) setSubmitted(true);
        else goTo(isEditing ? LAST_STEP : step + 1);
      })}
    >
      <p className="text-[0.95rem] font-bold text-teal-ink">{t.step(step + 1)}</p>
      <progress
        max={packetSections.length}
        value={step + 1}
        aria-label={t.step(step + 1)}
        className="mt-2 block h-2 w-full appearance-none overflow-hidden rounded-full bg-mint-2 [&::-moz-progress-bar]:bg-navy [&::-webkit-progress-bar]:bg-mint-2 [&::-webkit-progress-value]:bg-navy"
      />
      <h2 ref={headingRef} tabIndex={-1} className="h3 mt-6 outline-none">
        {section.title[lang]}
      </h2>
      <Button
        variant="outline"
        className="my-6"
        disabled={!form.ready}
        onClick={() => {
          form.replaceAnswers({ ...samplePacket, signedOn: today() });
        }}
      >
        {t.fill}
      </Button>

      {isLast ? (
        <div className="mb-8 grid gap-4">
          {packetSections.slice(0, LAST_STEP).map((answered, index) => (
            <section key={answered.id} className="card-lined p-5">
              <div className="mb-1 flex items-start justify-between gap-4">
                <h3 className="text-base font-extrabold text-ink">{answered.title[lang]}</h3>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`${t.edit}: ${answered.title[lang]}`}
                  onClick={() => {
                    goTo(index, true);
                  }}
                >
                  {t.edit}
                </Button>
              </div>
              <AnswerList section={answered} answers={form.answers} lang={lang} />
            </section>
          ))}
          {fields
            .filter(({ kind }) => kind === "confirm")
            .map((field) => (
              <section
                key={field.id}
                className="rounded-[var(--radius)] border-2 border-dashed border-line-3 p-5"
              >
                <h3 className="text-base font-extrabold text-ink">{field.label[lang]}</h3>
                <p className="mt-2 mb-4 text-[0.95rem] italic">{t.placeholder}</p>
                <ConfirmField field={field} form={form} lang={lang}>
                  {t.acknowledge}
                </ConfirmField>
              </section>
            ))}
        </div>
      ) : null}

      <DemoFields
        fields={isLast ? fields.filter(({ kind }) => kind !== "confirm") : fields}
        form={form}
        lang={lang}
      />

      <div className="mt-8 flex flex-wrap-reverse justify-between gap-3">
        {step === 0 || isEditing ? null : (
          <Button
            variant="outline"
            size="lg"
            onClick={() => {
              goTo(step - 1);
            }}
          >
            {t.back}
          </Button>
        )}
        <Button type="submit" size="lg" className="ms-auto" disabled={!form.ready}>
          {isLast ? t.submit : isEditing ? t.toReview : t.next}
        </Button>
      </div>
    </form>
  );
}
