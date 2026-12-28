import type { SchedulingFailureCode } from "@/domains/scheduling/contract/commands";

export interface CardType {
  readonly id: string;
  readonly name: string;
}

/** The type a booking starts on: the practice's new-patient visit when it
   has one by name, otherwise the first active type. */
export function defaultTypeId(types: readonly CardType[]): string | null {
  const named = types.find((type) => /new[\s-]*patient/iu.test(type.name));
  return named?.id ?? types.at(0)?.id ?? null;
}

/** What Book sends. */
export interface CardBookCommand {
  /** Null books the requester, whom the server registers from the request. */
  readonly patientId: string | null;
  readonly providerId: string;
  readonly locationId: string;
  readonly appointmentTypeId: string;
  readonly expectedTypeVersion: string;
  readonly start: { readonly date: string; readonly time: string };
  /** Null books a patient another visit, with no request behind it. */
  readonly sourceRequestId: string | null;
  readonly requestVersion: string | null;
}

/** `pending` means that it may have been booked: sending it again under the same key finds out. */
export type CardBookOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: SchedulingFailureCode };
