import "server-only";

import { z } from "zod";

const rowSchema = z.record(z.string(), z.unknown());
type Row = Readonly<z.infer<typeof rowSchema>>;

const fieldFor = (column: string) =>
  column.replaceAll(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());

/**
 * Decodes a database row with the contract it becomes. Each `snake_case` column fills the
 * `camelCase` field of the same name; `derive` supplies the fields that are named or shaped
 * another way. The contract checks every value and drops the columns it does not name, so
 * `columns` checks the ones `derive` may leave out.
 */
export function fromRow<Contract extends z.ZodType>(
  contract: Contract,
  derive?: (row: Row) => Row,
  columns: z.ZodType<Row> = rowSchema,
) {
  return z.preprocess((value, context) => {
    const row = columns.safeParse(value);
    if (!row.success) {
      context.addIssue({ code: "custom", message: "The row does not have the columns expected." });
      return z.NEVER;
    }
    // A key that already looks like a field is no column, so it cannot stand in for one.
    const held = Object.entries(row.data).filter(([key]) => key === key.toLowerCase());
    const fields = Object.fromEntries(held.map(([column, stored]) => [fieldFor(column), stored]));
    return { ...fields, ...derive?.(row.data) };
  }, contract);
}
