import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { canonicalJson } from "../operator/definitions";
import { isTableName, LEFT_BEHIND, TABLE_NAMES, TABLES } from "./schema";
import type { Row, TableName } from "./schema";

/* One export of the former portal: what every table held at one moment, after its writes were
   stopped. `legacy/export.sql` makes the files; the fictional data of the local portal comes as
   the same rows without them. */

export interface Source {
  /** Tells this export from every other one. An import only ever goes on with the one it began. */
  readonly digest: string;
  readonly rows: <Name extends TableName>(name: Name) => readonly Row<Name>[];
}

/** An export the importer cannot take whole. It says which table and column, never a value. */
export class UnknownSource extends Error {
  override readonly name = "UnknownSource";
}

/** The rows of every table, checked against what this importer was written for. */
export function sourceFrom(tables: Readonly<Record<string, readonly unknown[]>>): Source {
  const unknown = Object.keys(tables).filter((name) => !isTableName(name));
  if (unknown.length > 0) throw new UnknownSource(`Unknown tables: ${unknown.join(", ")}`);
  const given = new Map(Object.entries(tables));
  const digest = createHash("sha256");
  const read = new Map<TableName, readonly unknown[]>();
  for (const name of TABLE_NAMES) {
    const rows = given.get(name);
    if (rows === undefined) throw new UnknownSource(`The table ${name} is missing`);
    digest.update(`${name}\0`);
    read.set(
      name,
      rows.map((row, index) => {
        const parsed = TABLES[name].safeParse(row);
        if (!parsed.success) {
          const places = parsed.error.issues.map(({ path, code }) => `${path.join(".")} (${code})`);
          throw new UnknownSource(
            `Row ${index + 1} of ${name} does not read: ${places.join(", ")}`,
          );
        }
        digest.update(`${canonicalJson(parsed.data)}\n`);
        return parsed.data;
      }),
    );
  }
  return {
    digest: digest.digest("hex"),
    // Each table was read with the schema of its own name just above.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    rows: <Name extends TableName>(name: Name) => (read.get(name) ?? []) as readonly Row<Name>[],
  };
}

const inventorySchema = z.object({
  takenAt: z.string(),
  /** Whether every table refused writes when the export was made. */
  frozen: z.boolean(),
  tables: z.record(z.string(), z.object({ rows: z.int(), columns: z.array(z.string()) })),
});
export type Inventory = z.output<typeof inventorySchema>;

export const readInventory = (directory: string): Inventory =>
  inventorySchema.parse(JSON.parse(readFileSync(join(directory, "inventory.json"), "utf8")));

/** Reads an export from its folder. One that does not agree with its own inventory is refused. */
export function readExport(directory: string): Source {
  const { frozen, tables } = readInventory(directory);
  if (!frozen)
    throw new UnknownSource("The former portal still took writes when this was exported");
  const strangers = Object.keys(tables).filter(
    (name) => !isTableName(name) && !LEFT_BEHIND.has(name),
  );
  if (strangers.length > 0) throw new UnknownSource(`Unknown tables: ${strangers.join(", ")}`);
  const listed = new Map(Object.entries(tables));
  return sourceFrom(
    Object.fromEntries(
      TABLE_NAMES.map((name) => {
        const known = Object.keys(TABLES[name].shape).toSorted((a, b) => a.localeCompare(b));
        const { rows: expected, columns } = listed.get(name) ?? { rows: 0, columns: [] };
        const found = columns.toSorted((a, b) => a.localeCompare(b));
        if (found.join(" ") !== known.join(" ")) {
          const changed = [
            ...found.filter((column) => !known.includes(column)),
            ...known.filter((column) => !found.includes(column)),
          ];
          throw new UnknownSource(`Other columns than expected in ${name}: ${changed.join(", ")}`);
        }
        const lines = readFileSync(join(directory, `${name}.ndjson`), "utf8")
          .split("\n")
          .filter((line) => line !== "");
        if (lines.length !== expected) {
          throw new UnknownSource(`${name} has ${lines.length} rows and should have ${expected}`);
        }
        return [name, lines.map((line): unknown => JSON.parse(line))];
      }),
    ),
  );
}
