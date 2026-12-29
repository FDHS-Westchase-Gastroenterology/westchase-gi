import { isDevelopment } from "@/platform/medplum/settings";
import { isVercelPreview } from "@/platform/preview/environment";

/**
 * Whether this process keeps its application tables in its own memory and sends no email, as the
 * tests do. Vercel previews always use the fictional practice, never AWS.
 */
export const localFixturesEnabled = (): boolean =>
  isVercelPreview() || (isDevelopment() && process.env.WGI_LOCAL_FIXTURES === "enabled");
