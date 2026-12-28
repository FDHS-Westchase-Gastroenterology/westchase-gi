import {
  HONEYPOT_FIELD,
  INTAKE_API,
  intakeResponseSchema,
  SUBMISSION_FIELD,
} from "@/domains/requests/contract/intake";

/* Sending the form, and what became of it. A request may be saved although no answer came back,
   so everything but a clear answer is `unknown`. Sending the same form again is always safe: the
   server knows it by its identity, and saves it once. */

export interface RequestPayload {
  readonly name: string;
  readonly phone: string;
  readonly email: string;
  readonly location: string;
  readonly time: string;
  readonly message: string | undefined;
  readonly locale: string;
  readonly sourcePath: string;
  readonly [HONEYPOT_FIELD]: string;
  readonly [SUBMISSION_FIELD]: string;
}

export type SendOutcome =
  | { readonly kind: "saved" }
  | { readonly kind: "invalid"; readonly fieldErrors: Readonly<Record<string, string>> }
  /** Nothing was saved: `expired` needs a new identity, `failed` and `throttled` more time. */
  | { readonly kind: "expired" | "failed" | "throttled" }
  /** This form was saved before, with other details. */
  | { readonly kind: "conflict" }
  /** It may have been saved. */
  | { readonly kind: "unknown" };

/** Longer than the server looks for a lost answer before it says that it cannot tell. */
const FETCH_TIMEOUT_MS = 35_000;

const ANSWERS = new Set([200, 201, 400, 409, 429, 503]);

/** Throws at what this form's server never answers with, such as the page of a broken proxy. */
function requireAnswer({ status }: Response): void {
  if (!ANSWERS.has(status)) throw new TypeError(`No answer from the form: ${status}`);
}

export async function sendRequest(payload: RequestPayload): Promise<SendOutcome> {
  try {
    const response = await fetch(INTAKE_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    requireAnswer(response);
    const parsed = intakeResponseSchema.safeParse(await response.json());
    if (!parsed.success || parsed.data.ok !== response.ok) return { kind: "unknown" };
    if (parsed.data.ok) return { kind: "saved" };
    const { code, fieldErrors } = parsed.data;
    switch (code) {
      case "validation":
        return fieldErrors === undefined ? { kind: "failed" } : { kind: "invalid", fieldErrors };
      case "rate_limited":
        return { kind: "throttled" };
      case "expired":
      case "conflict":
        return { kind: code };
      case "pending":
        return { kind: "unknown" };
      case "unavailable":
      default:
        return { kind: "failed" };
    }
  } catch {
    // Timed out, or answered by something else, or unreadable.
    return { kind: "unknown" };
  }
}
