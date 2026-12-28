import { z } from "zod";

/* How a worker gets the secrets its role may read, and only those. `WGI_PARAMETERS` names them as
   `SETTING=/wgi/<env>/<worker>/<name>`, one after another with commas, and the Parameter Store
   extension that runs beside the function answers for their values. They are read once, when the
   function starts, and are never logged. Without that list, as on a developer's computer, the
   settings are already there. */

const EXTENSION = "http://localhost:2773/systemsmanager/parameters/get";
const DEADLINE_MS = 5000;

const ENTRY = /^([A-Z][A-Z0-9_]*)=(\/wgi\/[\w./-]+)$/u;

const answerSchema = z.object({ Parameter: z.object({ Value: z.string().min(1) }) });

async function parameter(name: string): Promise<string> {
  const url = new URL(EXTENSION);
  url.search = new URLSearchParams({ name, withDecryption: "true" }).toString();
  const response = await fetch(url, {
    headers: { "X-Aws-Parameters-Secrets-Token": process.env.AWS_SESSION_TOKEN ?? "" },
    signal: AbortSignal.timeout(DEADLINE_MS),
  });
  if (!response.ok) throw new Error(`A worker setting could not be read (${response.status})`);
  return answerSchema.parse(await response.json()).Parameter.Value;
}

export async function loadSettings(): Promise<void> {
  const wanted = (process.env.WGI_PARAMETERS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  await Promise.all(
    wanted.map(async (entry) => {
      const found = ENTRY.exec(entry);
      if (found === null) throw new Error("WGI_PARAMETERS names a setting that is not one");
      const [, setting, name] = found;
      process.env[setting] = await parameter(name);
    }),
  );
}
