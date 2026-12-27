import type { FormWorkflow } from "@/domains/practice/external-forms";

import type { Copy } from "./fields";

export const FORM_TITLES: Readonly<Record<FormWorkflow, Copy>> = {
  "appointment-request": { en: "Appointment Request", es: "Solicitud de cita" },
  "new-patient": {
    en: "New Patient Registration Packet",
    es: "Paquete de registro para pacientes nuevos",
  },
};
