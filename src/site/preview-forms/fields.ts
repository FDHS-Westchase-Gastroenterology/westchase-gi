import type { FormLocale } from "@/domains/practice/external-forms";

/**
 * The questions of the two simulated forms, in English and Spanish. The form,
 * the review step and the staff inbox all read these lists, and
 * docs/hushforms-blueprint.md hands the same questions to the clinic.
 */

export type Copy = Readonly<Record<FormLocale, string>>;

interface FieldOption {
  readonly value: string;
  readonly label: Copy;
}

interface FieldBase {
  readonly id: string;
  readonly label: Copy;
  readonly hint?: Copy;
  readonly required?: boolean;
  /** Asked only once another answer has this value. */
  readonly showWhen?: { readonly field: string; readonly value: string };
  /** Shares its row with the next narrow field. */
  readonly half?: boolean;
}

export interface TextFieldSpec extends FieldBase {
  readonly kind: "text" | "tel" | "email" | "date" | "zip" | "textarea";
}

interface ConfirmFieldSpec extends FieldBase {
  readonly kind: "confirm";
}

export interface SelectFieldSpec extends FieldBase {
  readonly kind: "select";
  readonly options: readonly FieldOption[];
}

interface RadioFieldSpec extends FieldBase {
  readonly kind: "radio";
  readonly options: readonly FieldOption[];
}

interface ChecksFieldSpec extends FieldBase {
  readonly kind: "checks";
  readonly options: readonly FieldOption[];
}

export type ChoiceFieldSpec = RadioFieldSpec | ChecksFieldSpec;

export type FieldSpec = TextFieldSpec | ConfirmFieldSpec | SelectFieldSpec | ChoiceFieldSpec;

export interface FormSection {
  readonly id: string;
  readonly title: Copy;
  readonly fields: readonly FieldSpec[];
}

/** Answers by field id. A `checks` answer joins its values with commas. */
export type Answers = Readonly<Partial<Record<string, string>>>;

function same(text: string): Copy {
  return { en: text, es: text };
}

function option(value: string, en: string, es: string): FieldOption {
  return { value, label: { en, es } };
}

const FULL_NAME: Copy = { en: "Full name", es: "Nombre completo" };
const BIRTH_DATE: Copy = { en: "Date of birth", es: "Fecha de nacimiento" };
const EMAIL: Copy = { en: "Email address", es: "Correo electrónico" };
const RELATIONSHIP: Copy = { en: "Relationship to patient", es: "Relación con el paciente" };
const MEMBER_ID: Copy = { en: "Member ID", es: "Número de miembro" };
const PHONE_HINT: Copy = { en: "For example, (813) 555-0142", es: "Por ejemplo, (813) 555-0142" };
const CHECKED: Copy = { en: "Checked", es: "Marcada" };
const HAS_INSURANCE = { field: "coverage", value: "insurance" } as const;

export function appointmentSection(providers: readonly string[]): FormSection {
  return {
    id: "request",
    title: { en: "Appointment request", es: "Solicitud de cita" },
    fields: [
      {
        id: "patientType",
        kind: "radio",
        label: { en: "Are you a new or existing patient?", es: "¿Es paciente nuevo o actual?" },
        required: true,
        options: [
          option("new", "New patient", "Paciente nuevo"),
          option("existing", "Existing patient", "Paciente actual"),
        ],
      },
      { id: "fullName", kind: "text", label: FULL_NAME, required: true },
      { id: "birthDate", kind: "date", label: BIRTH_DATE, required: true, half: true },
      {
        id: "phone",
        kind: "tel",
        label: { en: "Callback phone number", es: "Teléfono para devolverle la llamada" },
        hint: PHONE_HINT,
        required: true,
        half: true,
      },
      { id: "email", kind: "email", label: EMAIL },
      {
        id: "office",
        kind: "radio",
        label: { en: "Preferred office", es: "Oficina de preferencia" },
        required: true,
        options: [
          { value: "tampa", label: same("Tampa (Sheldon Rd)") },
          { value: "lutz", label: same("Lutz (Van Dyke Rd)") },
          option("either", "Either office", "Cualquiera de las dos"),
        ],
      },
      {
        id: "callback",
        kind: "select",
        label: { en: "Preferred callback window", es: "Horario preferido para la llamada" },
        half: true,
        options: [
          option("morning", "Morning", "Por la mañana"),
          option("afternoon", "Afternoon", "Por la tarde"),
          option("any", "Any time", "A cualquier hora"),
        ],
      },
      {
        id: "provider",
        kind: "select",
        label: { en: "Preferred provider", es: "Profesional de preferencia" },
        half: true,
        options: [
          option("first", "First available", "Primer horario disponible"),
          ...providers.map((name) => ({ value: name, label: same(name) })),
        ],
      },
      {
        id: "insurance",
        kind: "text",
        label: { en: "Insurance plan or carrier", es: "Plan o compañía de seguro" },
      },
      {
        id: "reason",
        kind: "textarea",
        label: { en: "Brief reason for visit", es: "Motivo breve de la visita" },
        hint: {
          en: "For example: screening colonoscopy, acid reflux (GERD), follow-up, abdominal symptoms",
          es: "Por ejemplo: colonoscopia de detección, reflujo ácido (ERGE), seguimiento, síntomas abdominales",
        },
      },
      {
        id: "acknowledged",
        kind: "confirm",
        label: {
          en: "I understand this form is for non-urgent requests only, and my appointment is not confirmed until scheduling staff call me back.",
          es: "Entiendo que este formulario es solo para solicitudes no urgentes y que mi cita no está confirmada hasta que el personal de citas me devuelva la llamada.",
        },
        required: true,
      },
    ],
  };
}

export const packetSections: readonly FormSection[] = [
  {
    id: "patient",
    title: {
      en: "Patient Details & Contact Preferences",
      es: "Datos del paciente y preferencias de contacto",
    },
    fields: [
      {
        id: "firstName",
        kind: "text",
        label: { en: "Legal first name", es: "Nombre legal" },
        required: true,
        half: true,
      },
      {
        id: "lastName",
        kind: "text",
        label: { en: "Legal last name", es: "Apellido legal" },
        required: true,
        half: true,
      },
      { id: "birthDate", kind: "date", label: BIRTH_DATE, required: true, half: true },
      {
        id: "sex",
        kind: "select",
        label: { en: "Administrative sex", es: "Sexo administrativo" },
        required: true,
        half: true,
        options: [
          option("female", "Female", "Femenino"),
          option("male", "Male", "Masculino"),
          option("other", "Other or unspecified", "Otro o sin especificar"),
        ],
      },
      {
        id: "language",
        kind: "select",
        label: { en: "Preferred language", es: "Idioma de preferencia" },
        options: [
          { value: "en", label: same("English") },
          { value: "es", label: same("Español") },
          { value: "vi", label: same("Tiếng Việt") },
          { value: "ko", label: same("한국어") },
          { value: "ar", label: same("العربية") },
          option("other", "Other", "Otro"),
        ],
      },
      {
        id: "street",
        kind: "text",
        label: { en: "Street address", es: "Dirección" },
        required: true,
      },
      { id: "city", kind: "text", label: { en: "City", es: "Ciudad" }, required: true },
      {
        id: "state",
        kind: "text",
        label: { en: "State", es: "Estado" },
        required: true,
        half: true,
      },
      {
        id: "zip",
        kind: "zip",
        label: { en: "ZIP code", es: "Código postal" },
        required: true,
        half: true,
      },
      {
        id: "phone",
        kind: "tel",
        label: { en: "Primary phone number", es: "Teléfono principal" },
        hint: PHONE_HINT,
        required: true,
      },
      {
        id: "sms",
        kind: "radio",
        label: {
          en: "May we contact you by text message?",
          es: "¿Podemos comunicarnos con usted por mensaje de texto?",
        },
        options: [option("yes", "Yes", "Sí"), option("no", "No", "No")],
      },
      { id: "email", kind: "email", label: EMAIL },
    ],
  },
  {
    id: "emergency",
    title: { en: "Emergency Contact", es: "Contacto de emergencia" },
    fields: [
      { id: "contactName", kind: "text", label: FULL_NAME, required: true },
      { id: "contactRelationship", kind: "text", label: RELATIONSHIP, required: true },
      {
        id: "contactPhone",
        kind: "tel",
        label: { en: "Phone number", es: "Número de teléfono" },
        hint: PHONE_HINT,
        required: true,
      },
    ],
  },
  {
    id: "insurance",
    title: { en: "Insurance & Referring Provider", es: "Seguro médico y médico remitente" },
    fields: [
      {
        id: "coverage",
        kind: "radio",
        label: { en: "Primary coverage", es: "Cobertura principal" },
        required: true,
        options: [
          option("insurance", "Insurance", "Seguro médico"),
          option("self-pay", "Self-pay", "Pago por cuenta propia"),
        ],
      },
      {
        id: "carrier",
        kind: "text",
        label: { en: "Primary insurance carrier", es: "Compañía de seguro principal" },
        required: true,
        showWhen: HAS_INSURANCE,
      },
      {
        id: "memberId",
        kind: "text",
        label: MEMBER_ID,
        required: true,
        half: true,
        showWhen: HAS_INSURANCE,
      },
      {
        id: "groupNumber",
        kind: "text",
        label: { en: "Group number", es: "Número de grupo" },
        half: true,
        showWhen: HAS_INSURANCE,
      },
      {
        id: "holderName",
        kind: "text",
        label: { en: "Policyholder name", es: "Nombre del titular de la póliza" },
        required: true,
        half: true,
        showWhen: HAS_INSURANCE,
      },
      {
        id: "holderRelationship",
        kind: "text",
        label: { en: "Policyholder relationship to patient", es: "Relación del titular con usted" },
        required: true,
        half: true,
        showWhen: HAS_INSURANCE,
      },
      {
        id: "secondaryCarrier",
        kind: "text",
        label: { en: "Secondary insurance carrier", es: "Compañía de seguro secundaria" },
        half: true,
        showWhen: HAS_INSURANCE,
      },
      {
        id: "secondaryMemberId",
        kind: "text",
        label: { en: "Secondary member ID", es: "Número de miembro secundario" },
        half: true,
        showWhen: HAS_INSURANCE,
      },
      {
        id: "referringName",
        kind: "text",
        label: {
          en: "Referring physician or primary care provider",
          es: "Médico remitente o de cabecera",
        },
        half: true,
      },
      {
        id: "referringPhone",
        kind: "tel",
        label: { en: "Their phone number", es: "Teléfono de ese médico" },
        half: true,
      },
      {
        id: "visitReason",
        kind: "textarea",
        label: { en: "Primary reason for visit", es: "Motivo principal de la visita" },
      },
    ],
  },
  {
    id: "history",
    title: {
      en: "GI Medical History, Medications & Allergies",
      es: "Antecedentes médicos, medicamentos y alergias",
    },
    fields: [
      {
        id: "conditions",
        kind: "checks",
        label: {
          en: "Have you had any of these? Check all that apply.",
          es: "¿Ha tenido alguna de estas condiciones? Marque todas las que correspondan.",
        },
        options: [
          option("gerd", "GERD / Acid Reflux", "ERGE / Reflujo ácido"),
          option("ulcers", "Ulcers", "Úlceras"),
          option("liver", "Gallbladder / Liver Disease", "Enfermedad de la vesícula o del hígado"),
          option(
            "colon",
            "Colon Polyps or Colon Cancer History",
            "Antecedentes de pólipos o cáncer de colon",
          ),
          option("ibd", "IBD / Crohn's / Colitis", "EII / Crohn / Colitis"),
          option("diabetes", "Diabetes", "Diabetes"),
          option("heart", "Heart Disease", "Enfermedad cardíaca"),
          option("thinners", "Blood-Thinning Medications", "Medicamentos anticoagulantes"),
        ],
      },
      {
        id: "procedures",
        kind: "textarea",
        label: {
          en: "Prior GI procedures or surgeries",
          es: "Procedimientos digestivos o cirugías anteriores",
        },
      },
      {
        id: "medications",
        kind: "textarea",
        label: { en: "Current medications", es: "Medicamentos actuales" },
      },
      {
        id: "allergies",
        kind: "radio",
        label: {
          en: "Do you have any drug, food or latex allergies?",
          es: "¿Tiene alergias a medicamentos, alimentos o látex?",
        },
        required: true,
        options: [option("none", "None known", "Ninguna conocida"), option("yes", "Yes", "Sí")],
      },
      {
        id: "allergyDetails",
        kind: "textarea",
        label: { en: "Allergy details", es: "Detalles de las alergias" },
        required: true,
        showWhen: { field: "allergies", value: "yes" },
      },
    ],
  },
  {
    id: "signature",
    title: {
      en: "Acknowledgments, Review & Signature",
      es: "Confirmaciones, revisión y firma",
    },
    fields: [
      {
        id: "privacy",
        kind: "confirm",
        label: {
          en: "HIPAA Notice of Privacy Practices",
          es: "Aviso de prácticas de privacidad (HIPAA)",
        },
        required: true,
      },
      {
        id: "financial",
        kind: "confirm",
        label: {
          en: "Financial & Cancellation Policy",
          es: "Política financiera y de cancelación",
        },
        required: true,
      },
      {
        id: "consent",
        kind: "confirm",
        label: { en: "Consent to Treat", es: "Consentimiento para el tratamiento" },
        required: true,
      },
      {
        id: "signature",
        kind: "text",
        label: {
          en: "Type your full name to sign",
          es: "Escriba su nombre completo para firmar",
        },
        required: true,
        half: true,
      },
      {
        id: "signedOn",
        kind: "date",
        label: { en: "Date signed", es: "Fecha de la firma" },
        required: true,
        half: true,
      },
    ],
  },
];

/** Obviously fictional, so a walkthrough never needs a real patient's details. */
export const sampleAppointment: Answers = {
  patientType: "new",
  fullName: "Jordan Sample",
  birthDate: "1980-04-15",
  phone: "(813) 555-0142",
  email: "jordan.sample@example.com",
  office: "tampa",
  callback: "morning",
  provider: "first",
  insurance: "Sample Health Plan",
  reason: "Screening colonoscopy",
  acknowledged: "yes",
};

export const samplePacket: Answers = {
  firstName: "Jordan",
  lastName: "Sample",
  birthDate: "1980-04-15",
  sex: "other",
  language: "en",
  street: "100 Sample Street",
  city: "Tampa",
  state: "FL",
  zip: "33626",
  phone: "(813) 555-0142",
  sms: "yes",
  email: "jordan.sample@example.com",
  contactName: "Casey Sample",
  contactRelationship: "Sibling",
  contactPhone: "(813) 555-0143",
  coverage: "insurance",
  carrier: "Sample Health Plan",
  memberId: "SAMPLE-0001",
  groupNumber: "DEMO-100",
  holderName: "Jordan Sample",
  holderRelationship: "Self",
  referringName: "Dr. Example",
  referringPhone: "(813) 555-0144",
  visitReason: "Screening colonoscopy",
  conditions: "gerd,colon",
  procedures: "None",
  medications: "Sample medication, 10 mg daily",
  allergies: "yes",
  allergyDetails: "Latex (sample answer)",
  privacy: "yes",
  financial: "yes",
  consent: "yes",
  signature: "Jordan Sample",
};

export function visibleFields(section: FormSection, answers: Answers): readonly FieldSpec[] {
  return section.fields.filter(
    ({ showWhen }) => showWhen === undefined || answers[showWhen.field] === showWhen.value,
  );
}

export function checkedValues(answer: string | undefined): ReadonlySet<string> {
  return new Set(answer === undefined || answer === "" ? [] : answer.split(","));
}

/** An answer as a person reads it, or "" when the question was left blank. */
export function readableAnswer(field: FieldSpec, answers: Answers, lang: FormLocale): string {
  const answer = answers[field.id]?.trim() ?? "";
  if (answer === "") return "";
  if (field.kind === "confirm") return CHECKED[lang];
  if (field.kind === "date") {
    return new Intl.DateTimeFormat(lang === "es" ? "es-US" : "en-US", {
      dateStyle: "long",
      timeZone: "UTC",
    }).format(new Date(`${answer}T00:00:00Z`));
  }
  if (field.kind === "select" || field.kind === "radio" || field.kind === "checks") {
    const chosen = checkedValues(answer);
    return field.options
      .filter(({ value }) => chosen.has(value))
      .map(({ label }) => label[lang])
      .join(", ");
  }
  return answer;
}
