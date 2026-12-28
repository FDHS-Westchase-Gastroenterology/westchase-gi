/* The fictional practice whole: who works there, their records, and the export of the former portal
   that carries all of it into Medplum. The same seed and clock always make the same practice. */
import { generateDemoData } from "./generate.mjs";
import { exportTables } from "./history.mjs";
import { clinicianRoster } from "./roster.mjs";

/** The administrator at the front desk, who also hears about new requests. */
export const FRONT_DESK = "front.desk@mock.com";

const fixedId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** The generated rows, for the demo-data checks and the summary. */
export const generatePractice = ({ seed, now, profile }) =>
  generateDemoData({
    seed,
    now,
    profile,
    staff: {
      operator: { id: fixedId(0), email: FRONT_DESK },
      clinicians: Object.fromEntries(clinicianRoster().map(({ key }, i) => [key, fixedId(i + 1)])),
    },
  });

/**
 * Every table of the former portal, holding those rows and somebody to notify.
 *
 * @returns {Readonly<Record<string, readonly unknown[]>>}
 */
export function exportPractice(data, now) {
  const at = new Date(now).toISOString();
  return {
    ...exportTables(data),
    notification_recipients: [
      {
        id: fixedId(1000),
        email: FRONT_DESK,
        label: "Front desk",
        active: true,
        created_at: at,
        updated_at: at,
      },
    ],
  };
}
