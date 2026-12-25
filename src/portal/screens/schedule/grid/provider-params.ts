import { z } from "zod";

const PROVIDER_ID = z.uuid();
const PROVIDERS_PARAM = z.string().catch("");

/** Provider ids from `?providers=a,b,c`: well-formed, distinct, in order. */
export function parseProviderIds(value: string | readonly string[] | undefined): string[] {
  const ids = new Set<string>();
  for (const part of PROVIDERS_PARAM.parse(value).split(",")) {
    const id = part.trim().toLowerCase();
    if (PROVIDER_ID.safeParse(id).success) ids.add(id);
  }
  return [...ids];
}

/** Which providers the week shows: two or three active `providers=`
    compare in the order given; otherwise an active `provider=`, then the
    remembered provider while still active, then the first active one. */
export function weekProviderIds(
  choice: Readonly<{
    activeIds: readonly string[];
    providers: string | readonly string[] | undefined;
    provider: string | readonly string[] | undefined;
    remembered: string | null;
  }>,
): string[] {
  const active = new Set(choice.activeIds);
  const compared = parseProviderIds(choice.providers).filter((id) => active.has(id));
  if (compared.length >= 2) return compared.slice(0, 3);
  const single = parseProviderIds(choice.provider).find((id) => active.has(id));
  if (single !== undefined) return [single];
  if (choice.remembered !== null && active.has(choice.remembered)) return [choice.remembered];
  return choice.activeIds.slice(0, 1);
}
