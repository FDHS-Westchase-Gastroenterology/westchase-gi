"use client";

import { useState } from "react";

import { Button } from "@/design/ui/button";
import type { FormLocale } from "@/domains/practice/external-forms";
import { site } from "@/domains/practice/site";

import { DemoFields } from "./DemoField";
import { DemoReceipt } from "./DemoReceipt";
import { appointmentSection, sampleAppointment } from "./fields";
import { StaffInbox } from "./StaffInbox";
import { useDemoForm } from "./use-demo-form";

const COPY = {
  en: {
    urgentHeading: "For non-urgent requests only",
    emergency: "Medical emergency? Call 911.",
    urgent: "Urgent clinical concern? Call us at",
    fill: "Fill sample data",
    submit: "Submit request",
    receipt: "Request received",
    confirmation:
      "We received your request. Our team will call you to schedule. Your appointment is not yet booked.",
    subject: "Appointment Request",
    offices: { tampa: "Tampa", lutz: "Lutz", either: "Either office" },
  },
  es: {
    urgentHeading: "Solo para solicitudes no urgentes",
    emergency: "¿Emergencia médica? Llame al 911.",
    urgent: "¿Inquietud clínica urgente? Llámenos al",
    fill: "Llenar con datos de ejemplo",
    submit: "Enviar solicitud",
    receipt: "Solicitud recibida",
    confirmation:
      "Recibimos su solicitud. Nuestro equipo le llamará para programar su cita. Su cita aún no está confirmada.",
    subject: "Solicitud de cita",
    offices: { tampa: "Tampa", lutz: "Lutz", either: "Cualquier oficina" },
  },
} as const;

interface AppointmentRequestDemoProps {
  lang: FormLocale;
  /** Names with their credentials, read on the server. */
  providers: readonly string[];
}

/** The simulated callback request. It sends and stores nothing. */
export function AppointmentRequestDemo({ lang, providers }: Readonly<AppointmentRequestDemoProps>) {
  const form = useDemoForm();
  const [submitted, setSubmitted] = useState(false);
  const t = COPY[lang];
  const section = appointmentSection(providers);

  if (submitted) {
    const { office, fullName = "" } = form.answers;
    const officeName =
      office === "tampa" || office === "lutz" ? t.offices[office] : t.offices.either;
    return (
      <>
        <DemoReceipt
          heading={t.receipt}
          lang={lang}
          onReset={() => {
            form.replaceAnswers({});
            setSubmitted(false);
          }}
        >
          <p>{t.confirmation}</p>
        </DemoReceipt>
        <StaffInbox
          subject={`${t.subject} — ${officeName} — ${fullName.trim()}`}
          sections={[section]}
          answers={form.answers}
          lang={lang}
        />
      </>
    );
  }

  return (
    <form
      noValidate
      autoComplete="off"
      className="card p-6 sm:p-8"
      onSubmit={form.submitTo(section.fields, () => {
        setSubmitted(true);
      })}
    >
      <div className="rounded-[var(--radius)] bg-mint p-5 text-[0.95rem] text-ink">
        <p className="font-extrabold">{t.urgentHeading}</p>
        <p className="mt-1">
          {t.emergency} {t.urgent}{" "}
          <a href={site.phone.href} className="link-plain bidi-ltr whitespace-nowrap">
            {site.phone.display}
          </a>
          .
        </p>
      </div>
      <Button
        variant="outline"
        className="my-6"
        disabled={!form.ready}
        onClick={() => {
          form.replaceAnswers(sampleAppointment);
        }}
      >
        {t.fill}
      </Button>
      <DemoFields fields={section.fields} form={form} lang={lang} />
      <Button type="submit" size="lg" className="mt-8 w-full sm:w-auto" disabled={!form.ready}>
        {t.submit}
      </Button>
    </form>
  );
}
