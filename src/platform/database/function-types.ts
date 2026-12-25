import type { Json } from "@/platform/json";

import type { databaseFunctions } from "./functions";

/** The PostgreSQL argument types the registry may name, as TypeScript sends them. */
interface ArgumentTypes {
  bigint: number;
  boolean: boolean;
  date: string;
  integer: number;
  jsonb: Json;
  text: string;
  "text[]": readonly string[];
  "timestamp with time zone": string;
  uuid: string;
  "uuid[]": readonly string[];
}

type SqlTypes = Readonly<Record<string, keyof ArgumentTypes>>;

/** One registry entry. An `optional` argument falls back to its SQL default. */
export interface DatabaseFunction {
  readonly args: SqlTypes;
  readonly optional?: SqlTypes;
  readonly returns: string;
}

type Values<Types> = {
  readonly [Name in keyof Types]: Types[Name] extends keyof ArgumentTypes
    ? ArgumentTypes[Types[Name]] | null
    : never;
};

type Arguments<Definition> = Definition extends { args: infer Args }
  ? keyof Args extends never
    ? Readonly<Record<string, never>>
    : Values<Args>
  : never;

export type DatabaseFunctionName = keyof typeof databaseFunctions;

/** Named arguments per function, read off the generated registry. */
export type DatabaseFunctionArgs = {
  [Name in DatabaseFunctionName]: (typeof databaseFunctions)[Name] extends {
    args: infer Args;
    optional: infer Optional;
  }
    ? Values<Args> & Partial<Values<Optional>>
    : Arguments<(typeof databaseFunctions)[Name]>;
};
