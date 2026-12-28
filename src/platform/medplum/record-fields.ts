import { z } from "zod";

import { MedplumFailure } from "./failure";
import {
  booleanIn,
  codeOf,
  dateIn,
  decimalIn,
  extBoolean,
  extCode,
  extDate,
  extDecimal,
  extensionOf,
  extensionsOf,
  extGroup,
  extInstant,
  extInteger,
  extReference,
  extString,
  integerIn,
  isoOf,
  otherExtensions,
  referenceIn,
  stringIn,
} from "./fhir";
import type { Extended, Extension, ResourceType } from "./fhir";

/* What this practice keeps in a record beside FHIR's own elements, stated once. A table names each
   fact, the extension that holds it and what it may be. The record's type, its check, how it is
   written, how it is read and which extensions are its own all come from that table. */

/** One fact: what it may be, and the way to its extensions and back. */
export interface Field<Value> {
  readonly names: readonly string[];
  readonly schema: z.ZodType<Value>;
  write(value: Value): readonly Extension[];
  /** What is there, before anyone knows that it makes sense; null for nothing, undefined for native elements. */
  read(element: Extended | undefined): unknown;
}

type Table = Readonly<Record<string, Field<unknown>>>;

export interface Fields<Facts extends Table> {
  readonly names: readonly string[];
  readonly schema: z.ZodObject<{ -readonly [Fact in keyof Facts]: Facts[Fact]["schema"] }>;
  /** The extensions of a record, after whatever else its last version carried. */
  write(
    record: { readonly [Fact in keyof Facts]: z.output<Facts[Fact]["schema"]> },
    current?: Extended,
  ): Extension[];
  read(element: Extended | undefined): { readonly [Fact in keyof Facts]: unknown };
}

/** The record a table describes. */
export type RecordOf<Described extends { readonly schema: z.ZodType }> = Readonly<
  z.output<Described["schema"]>
>;

export function fields<Facts extends Table>(table: Facts): Fields<Facts>;
export function fields(table: Table): Fields<Table> {
  const facts = Object.entries(table);
  const names = facts.flatMap(([, field]) => field.names);
  return {
    names,
    schema: z.object(Object.fromEntries(facts.map(([fact, { schema }]) => [fact, schema]))),
    write: (record, current) => [
      ...otherExtensions(current, names),
      ...facts.flatMap(([fact, field]) => field.write(record[fact])),
    ],
    read: (element) =>
      Object.fromEntries(facts.map(([fact, field]) => [fact, field.read(element)])),
  };
}

/** What was found, when all of it makes sense. A record that does not read is an incident, never a
 * record left out. */
export function whole<Value>(schema: z.ZodType<Value>, found: unknown): Value {
  const parsed = schema.safeParse(found);
  if (!parsed.success) throw new MedplumFailure("integrity");
  return parsed.data;
}

/* The kinds of fact. */

const valueKind =
  <Raw>(
    write: (name: string, value: Raw) => readonly Extension[],
    read: (element: Extended | undefined, name: string) => Raw | null,
  ) =>
  <Value extends Raw>(name: string, schema: z.ZodType<Value>): Field<Value> => ({
    names: [name],
    schema,
    write: (value) => write(name, value),
    read: (element) => read(element, name),
  });

export const text = valueKind<string>(extString, stringIn);
export const code = valueKind<string>(extCode, codeOf);
export const integer = valueKind<number>(extInteger, integerIn);
/** For whole numbers beyond FHIR's 32-bit `integer`, such as an amount in cents. */
export const decimal = valueKind<number>(extDecimal, decimalIn);
const dayKind = valueKind<string>(extDate, dateIn);
const booleanKind = valueKind<boolean>(extBoolean, booleanIn);

export const instant = (name: string): Field<string> => ({
  names: [name],
  schema: z.iso.datetime(),
  write: (value) => extInstant(name, value),
  read: (element) => {
    const raw = extensionOf(element, name)?.valueInstant;
    return raw === undefined ? null : (isoOf(raw) ?? raw);
  },
});
export const day = (name: string) => dayKind(name, z.iso.date());
export const boolean = (name: string) => booleanKind(name, z.boolean());

/** What moves on with every change to a record, or to one part of it. */
export const version = (name: string) => integer(name, z.int().positive());

/** Written down only when it is so. */
export const flag = (name: string): Field<boolean> => ({
  names: [name],
  schema: z.boolean(),
  write: (value) => extBoolean(name, value ? true : null),
  read: (element) => booleanIn(element, name) === true,
});

/** The id of another record. */
export const reference = (name: string, resourceType: ResourceType): Field<string> => ({
  names: [name],
  schema: z.string(),
  write: (id) => extReference(name, resourceType, id),
  read: (element) => referenceIn(element, name, resourceType),
});

/** Several facts in one extension. */
export const group = <Value>(
  name: string,
  members: Pick<Field<Value>, "read" | "schema" | "write">,
): Field<Value> => ({
  names: [name],
  schema: members.schema,
  write: (value) => [extGroup(name, members.write(value))],
  read: (element) => {
    const found = extensionOf(element, name);
    return found === undefined ? null : members.read(found);
  },
});

/** The same facts as many times as there are, in order. */
export const groups = <Value>(
  name: string,
  members: Pick<Field<Value>, "read" | "schema" | "write">,
): Field<readonly Value[]> => ({
  names: [name],
  schema: z.array(members.schema),
  write: (values) => values.map((value) => extGroup(name, members.write(value))),
  read: (element) => extensionsOf(element, name).map((found) => members.read(found)),
});

/** A fact that FHIR has an element of its own for, which the record's mapping writes and reads. */
export const native = <Value>(schema: z.ZodType<Value>): Field<Value> => ({
  names: [],
  schema,
  write: () => [],
  read: () => undefined,
});

/** A fact that may be missing. */
export const orNull = <Value>(field: Field<Value>): Field<Value | null> => ({
  ...field,
  schema: field.schema.nullable(),
  write: (value) => (value === null ? [] : field.write(value)),
});

/** A fact that counts as missing when what is there does not make sense. */
export const orNone = <Value>(field: Field<Value>): Field<Value | null> => {
  const known = orNull(field);
  return { ...known, schema: known.schema.catch(null) };
};
