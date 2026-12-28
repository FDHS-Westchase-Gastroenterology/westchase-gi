import { z } from "zod";

/** JSON values after a boundary decode. Not a stand-in for domain types. */
export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };

export type JsonObject = Readonly<Record<string, Json>>;

export const jsonSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonSchema),
    z.record(z.string(), jsonSchema),
  ]),
);

export const jsonObjectSchema: z.ZodType<JsonObject> = z.record(z.string(), jsonSchema);

const isJsonArray = (value: Json | undefined): value is readonly Json[] => Array.isArray(value);

export const asJsonObject = (value: Json | undefined): JsonObject | null =>
  typeof value === "object" && value !== null && !isJsonArray(value) ? value : null;

export const asJsonString = (value: Json | undefined): string | null =>
  typeof value === "string" ? value : null;

export const asJsonNumber = (value: Json | undefined): number | null =>
  typeof value === "number" ? value : null;

export const asJsonBoolean = (value: Json | undefined): boolean | null =>
  typeof value === "boolean" ? value : null;

export const asJsonArray = (value: Json | undefined): readonly Json[] | null =>
  isJsonArray(value) ? value : null;

/** Decodes a Request JSON body through jsonSchema, or null when missing/malformed. */
export async function readJsonBody(request: Request): Promise<Json | null> {
  try {
    const parsed = jsonSchema.safeParse(await request.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
