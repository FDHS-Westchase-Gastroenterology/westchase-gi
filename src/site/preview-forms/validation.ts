import type { Answers, Copy, FieldSpec } from "./fields";

const REQUIRED: Copy = { en: "Please answer this question.", es: "Responda esta pregunta." };
const CONFIRM: Copy = {
  en: "Please check this box to continue.",
  es: "Marque esta casilla para continuar.",
};
const PHONE: Copy = {
  en: "Enter a 10-digit US phone number.",
  es: "Ingrese un número de teléfono de EE. UU. de 10 dígitos.",
};
const EMAIL: Copy = {
  en: "Enter an email address like name@example.com.",
  es: "Ingrese un correo como nombre@example.com.",
};
const ZIP: Copy = { en: "Enter a 5-digit ZIP code.", es: "Ingrese un código postal de 5 dígitos." };
const FUTURE: Copy = {
  en: "This date can't be in the future.",
  es: "Esta fecha no puede ser futura.",
};

/** Today where the visitor is, as a date input writes it. */
export function today(): string {
  return new Date().toLocaleDateString("en-CA");
}

/** What is wrong with an answer, or null. */
export function problemWith(field: FieldSpec, answers: Answers): Copy | null {
  const answer = answers[field.id]?.trim() ?? "";
  if (answer === "") {
    if (field.required !== true) return null;
    return field.kind === "confirm" ? CONFIRM : REQUIRED;
  }
  if (field.kind === "tel") {
    const isPhone =
      /^[\d\s().+-]+$/u.test(answer) && /^1?\d{10}$/u.test(answer.replaceAll(/\D/gu, ""));
    return isPhone ? null : PHONE;
  }
  if (field.kind === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(answer) ? null : EMAIL;
  if (field.kind === "zip") return /^\d{5}(?:-\d{4})?$/u.test(answer) ? null : ZIP;
  if (field.kind === "date") return answer > today() ? FUTURE : null;
  return null;
}
