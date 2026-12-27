import { Mail } from "@/design/icons";
import type { FormLocale } from "@/domains/practice/external-forms";

import { AnswerList } from "./AnswerList";
import type { Answers, FormSection } from "./fields";

const COPY = {
  en: {
    heading: "What Clinic Staff Receive (Simulated Hushmail Delivery)",
    lead: "The answers above, as an encrypted message in the clinic's Hushmail inbox.",
    from: "From",
    sender: "Hushforms (simulated)",
    to: "To",
    inbox: "The Hushmail inbox the clinic chooses",
    subject: "Subject",
    realityHeading: "Option 2: how this works day to day",
    reality: [
      "It needs a verified clinic Hushmail for Healthcare account, a signed HIPAA BAA and an active form slot.",
      "Each request arrives as an email in an inbox the clinic monitors. There is no /admin status queue (New → Contacted → Booked → Closed), no callback tracker, no staff notes and no shared audit trail.",
      "Without a verified Hushmail BAA, both online Appointment Requests and online New Patient Forms stay disabled on Production.",
    ],
  },
  es: {
    heading: "Lo que recibe el personal de la clínica (entrega simulada de Hushmail)",
    lead: "Las respuestas anteriores, como un mensaje cifrado en la bandeja de Hushmail de la clínica.",
    from: "De",
    sender: "Hushforms (simulado)",
    to: "Para",
    inbox: "La bandeja de Hushmail que elija la clínica",
    subject: "Asunto",
    realityHeading: "Opción 2: cómo funciona en el día a día",
    reality: [
      "Requiere una cuenta verificada de Hushmail for Healthcare de la clínica, un acuerdo BAA de HIPAA firmado y un formulario activo disponible.",
      "Cada solicitud llega como un correo a una bandeja que la clínica supervisa. No hay cola de estados en /admin (Nueva → Contactada → Programada → Cerrada), ni seguimiento de llamadas, ni notas del personal, ni un registro de auditoría compartido.",
      "Sin un BAA de Hushmail verificado, tanto las solicitudes de cita en línea como los formularios en línea para pacientes nuevos permanecen desactivados en Producción.",
    ],
  },
} as const;

interface StaffInboxProps {
  subject: string;
  sections: readonly FormSection[];
  answers: Answers;
  lang: FormLocale;
}

/** The message staff would get, and what choosing this option means for them. */
export function StaffInbox({ subject, sections, answers, lang }: Readonly<StaffInboxProps>) {
  const t = COPY[lang];
  const envelope = [
    { label: t.from, value: t.sender },
    { label: t.to, value: t.inbox },
    { label: t.subject, value: subject },
  ];
  return (
    <section data-testid="staff-inbox" className="mt-10 border-t-2 border-line-2 pt-10">
      <h2 className="h3">{t.heading}</h2>
      <p className="mt-2">{t.lead}</p>

      <article className="card-lined mt-6 overflow-hidden">
        <header className="flex items-start gap-3 bg-navy px-5 py-4 text-on-dark sm:px-6">
          <Mail className="mt-1 h-5 w-5 flex-none text-amber" />
          <dl className="grid min-w-0 gap-1 text-[0.92rem]">
            {envelope.map(({ label, value }) => (
              <div key={label} className="flex min-w-0 gap-2">
                <dt className="flex-none text-on-dark-muted">{label}:</dt>
                <dd className="min-w-0 font-bold wrap-anywhere">{value}</dd>
              </div>
            ))}
          </dl>
        </header>
        <div className="grid gap-6 px-5 py-5 sm:px-6">
          {sections.map((section) => (
            <section key={section.id}>
              <h3 className="mb-1 text-[0.95rem] font-extrabold text-teal-ink">
                {section.title[lang]}
              </h3>
              <AnswerList section={section} answers={answers} lang={lang} />
            </section>
          ))}
        </div>
      </article>

      <aside className="mt-6 rounded-[var(--radius-lg)] bg-amber-soft p-6">
        <h3 className="text-base font-extrabold text-ink">{t.realityHeading}</h3>
        <ul className="list-check list-check--amber mt-4 text-[0.95rem]">
          {t.reality.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </aside>
    </section>
  );
}
