/* What marks a fixture person as invented: an @mock.com address and a phone in the block reserved
   for fiction, 555-0100 to 555-0199. Each fixture stack holds its rows to more than this. */

export const MOCK_EMAIL_DOMAIN = "mock.com";

const FICTIONAL_PHONE = /^(\d{3})55501\d{2}$/;

/** The ten-digit fictional number `n` (0 to 99) in an area code. */
export const fictionalPhone = (area, n) => `${area}55501${String(n).padStart(2, "0")}`;

/** Whether a stored phone is in the fictional block, in `area` when one is given. */
export function isFictionalPhone(phone, area) {
  const match = FICTIONAL_PHONE.exec(phone);
  return match !== null && (area === undefined || match[1] === area);
}

/** @param {string} email @returns {boolean} */
export const isMockEmail = (email) => email.endsWith(`@${MOCK_EMAIL_DOMAIN}`);

/**
 * Whether an auth user is one an interrupted end-to-end run left behind.
 *
 * @param {string | undefined} email
 */
export const isStrandedTestEmail = (email) => email?.endsWith("@example.test") === true;
