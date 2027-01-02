import { z } from "zod";

const mailboxSchema = z.email().max(254);

/** The shape a typed address must have before Auth or the email service has the last word. */
export const ADDRESS_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isMailbox(value: string): boolean {
  return mailboxSchema.safeParse(value).success;
}
