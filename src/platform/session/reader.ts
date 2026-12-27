import "server-only";

import { cache } from "react";

import type { FhirReader } from "@/platform/medplum/search";
import { readerFor } from "@/platform/medplum/user-client";

import { sessionAccessToken } from "./auth";

/**
 * Reads as the signed-in staff member, for one request of theirs: the server applies their own
 * access policy to every search. Throws when nobody is signed in.
 */
export const staffReader = cache(async (): Promise<FhirReader> =>
  readerFor(await sessionAccessToken()),
);
