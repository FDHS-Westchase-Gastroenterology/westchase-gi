import { z } from "zod";

/** The version of a record a read gave out. Whoever holds it hands it back as it came, and never
 * compares, counts or sorts by it. */
export const versionSchema = z.string().min(1).max(64);
