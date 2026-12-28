import "server-only";

import { PAGE_READ_DEADLINE_MS } from "@/platform/http/bounded-reads";

import { MedplumConnection } from "./connection";
import { FhirReader } from "./search";
import { medplumBaseUrl } from "./settings";

/**
 * Reads as the signed-in staff member, whose own access policy decides what comes back. Build one
 * for each request and drop it: it holds one person's token and no state worth keeping.
 */
export const readerFor = (accessToken: string, readDeadlineMs = PAGE_READ_DEADLINE_MS) =>
  new FhirReader(new MedplumConnection({ baseUrl: medplumBaseUrl(), accessToken, readDeadlineMs }));
