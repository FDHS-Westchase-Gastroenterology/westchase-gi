import { z } from "zod";

const mailboxSchema = z.email().max(254);

export function isMailbox(value: string): boolean {
  return mailboxSchema.safeParse(value).success;
}
