/* Canonical practice clinician roster (names, credentials, bilingual print roles,
   and published BCP-47 languages). Five-locale website biographies and cards live
   in `src/site/content/data/providers.json`. */

export interface RosterEntry {
  readonly id: string;
  readonly name: string;
  readonly credentials: string;
  readonly role: { readonly en: string; readonly es: string };
  readonly languages?: readonly string[];
}

export const physicians: readonly RosterEntry[] = [
  {
    id: "john-chang",
    name: "John Chang",
    credentials: "MD, FACG",
    role: { en: "Gastroenterologist", es: "Gastroenterólogo" },
    languages: ["en", "ko"],
  },
  {
    id: "amir-awad",
    name: "Amir Awad",
    credentials: "MD",
    role: { en: "Gastroenterologist", es: "Gastroenterólogo" },
    languages: ["en", "ar"],
  },
  {
    id: "alfredo-mendoza",
    name: "Alfredo Mendoza",
    credentials: "MD, MS",
    role: { en: "Gastroenterologist", es: "Gastroenterólogo" },
    languages: ["en", "es"],
  },
];

export const nursePractitioners = {
  individuals: [
    {
      id: "yanessa-ricardo",
      name: "Yanessa Ricardo",
      credentials: "MSN, APRN, FNP-C",
      role: {
        en: "Family Nurse Practitioner",
        es: "Enfermera Practicante Familiar",
      },
    },
    {
      id: "taylor-emmerman",
      name: "Taylor Emmerman",
      credentials: "MSN, APRN, FNP-C",
      role: {
        en: "Family Nurse Practitioner",
        es: "Enfermera Practicante Familiar",
      },
    },
  ] satisfies readonly RosterEntry[],
} as const;

export const infusionNurse: RosterEntry = {
  id: "juliet-oliva",
  name: "Juliet Oliva",
  credentials: "RN, BSN",
  role: {
    en: "Practice Manager & Infusion Nurse",
    es: "Gerente de la Oficina y Enfermera de Infusión",
  },
};
