import "server-only";

import { z } from "zod";

const rowSchema = z.record(z.string(), z.unknown());
type Row = Readonly<z.infer<typeof rowSchema>>;

const fieldFor = (column: string) =>
  column.replaceAll(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());

/**
 * Decodes a database row with the contract it becomes. Each `snake_case` column fills the
 * `camelCase` field of the same name; `derive` supplies the fields that are named or shaped
 * another way. The contract checks every value and drops the columns it does not name.
 */
export function fromRow<Contract extends z.ZodType>(
  contract: Contract,
  derive?: (row: Row) => Row,
) {
  return z.preprocess((value) => {
    const row = rowSchema.safeParse(value);
    if (!row.success) return value;
    const fields = new Map(
      Object.entries(row.data).map(([column, held]) => [fieldFor(column), held]),
    );
    return { ...Object.fromEntries(fields), ...derive?.(row.data) };
  }, contract);
}
