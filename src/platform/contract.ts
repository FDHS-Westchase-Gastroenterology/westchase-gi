import { z } from "zod";

/* The shapes every domain's contract is written with. Safe to import in the browser. */

/** The version of a record a read gave out. Whoever holds it hands it back as it came, and never
 * compares, counts or sorts by it. */
export const versionSchema = z.string().min(1).max(64);
export const timestampSchema = z.iso.datetime({ offset: true });
/** A day somebody chose. A date field gives the year 0000 while it is still being typed. */
export const dateSchema = z.iso.date().refine((date) => !date.startsWith("0000-"));
export const countSchema = z.number().int().nonnegative();
/** Who did something. Work from before the move to Medplum may name someone without an account. */
export const personSchema = z.object({ id: z.uuid().nullable(), email: z.string() });

/** An object a contract gives out. Whoever receives it only reads it. */
export const row = <Shape extends z.ZodRawShape>(shape: Shape) => z.object(shape).readonly();
export const rows = <Shape extends z.ZodRawShape>(shape: Shape) => z.array(row(shape)).readonly();

/** A command under the key that makes it safe to send again. */
export const commandInput = <Command extends z.ZodType>(command: Command) =>
  z.strictObject({ idempotencyKey: z.uuid(), command });

/** Why nothing was done or shown, and the version of a record that has moved on. */
export const failureSchema = <const Codes extends readonly string[]>(codes: Codes) =>
  z.object({ ok: z.literal(false), code: z.enum(codes), currentVersion: versionSchema.optional() });

/** What was asked for, or why there is none. */
export const outcome = <Failure extends z.ZodType, Shape extends z.ZodRawShape>(
  failure: Failure,
  shape: Shape,
) => z.union([row({ ok: z.literal(true), ...shape }), failure.readonly()]);
