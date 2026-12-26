import "server-only";

export function requiredEnv(names: readonly string[]): string {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value !== undefined && value !== "") return value;
  }

  throw new Error(`Missing required server environment: ${names.join(" or ")}`);
}

export function supabaseUrl(): string {
  return requiredEnv(["NEXT_PUBLIC_SUPABASE_URL"]);
}
