import { z } from "zod";

import { reconcile } from "@/domains/activity/server/recovery/sweep";
import { deliver } from "@/domains/notifications/server/deliveries";
import type { DeliveryRound } from "@/domains/notifications/server/deliveries";
import { previewRetention } from "@/domains/requests/server/retention-preview";
import { sendPortalEmail } from "@/platform/email/email-provider";
import { portalUrl } from "@/platform/http/portal-url";
import { connectAs } from "@/platform/medplum/clients";
import { FhirReader } from "@/platform/medplum/search";

import { loadSettings } from "../settings";

/* The routine worker's entry point. Each schedule names one job. What a run says about itself is
   counts, kinds of trouble and random codes: never whom or what they are about. */

const eventSchema = z.object({
  job: z.enum(["deliveries", "reconciliation", "retention-preview"]),
});
type Job = z.output<typeof eventSchema>["job"];

type Report =
  | { readonly job: "deliveries"; readonly ended: DeliveryRound }
  | {
      readonly job: "reconciliation";
      readonly opened: number;
      readonly closed: number;
      readonly settled: number;
      readonly isPartial: boolean;
    }
  | {
      readonly job: "retention-preview";
      readonly unconverted: number;
      readonly converted: number;
      readonly held: number;
      readonly unclassified: number;
      readonly audits: number;
    };

/** One line for the alarm that watches the log: that somebody has to look, and at which case. */
function alert(reference: string): void {
  console.error(JSON.stringify({ alert: "recovery-case-opened", reference }));
}

async function run(job: Job): Promise<Report> {
  switch (job) {
    case "deliveries": {
      const ended = await deliver({
        sendEmail: sendPortalEmail,
        portalUrl: portalUrl("/admin"),
      });
      return { job, ended };
    }
    case "reconciliation": {
      const { opened, closed, settled, isPartial } = await reconcile();
      for (const reference of opened) alert(reference);
      return { job, opened: opened.length, closed, settled: settled.length, isPartial };
    }
    case "retention-preview": {
      const reader = new FhirReader(await connectAs("reconciliation-job"));
      const { audits, ...requests } = await previewRetention(reader, new Date());
      return {
        job,
        unconverted: requests.unconverted.length,
        converted: requests.converted.length,
        held: requests.held.length,
        unclassified: requests.unclassified.length,
        audits,
      };
    }
    default:
      return job satisfies never;
  }
}

await loadSettings();

export const handler = async (event: unknown): Promise<Report> => {
  const report = await run(eventSchema.parse(event).job);
  console.info(JSON.stringify(report));
  return report;
};
