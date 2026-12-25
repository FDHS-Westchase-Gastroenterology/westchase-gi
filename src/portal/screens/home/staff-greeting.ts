const NON_PERSONAL_FIRST_TOKENS = new Set([
  "admin",
  "administrator",
  "portal",
  "staff",
  "system",
  "user",
]);

export function greetingName(displayName: string): string | null {
  const trimmed = displayName.trim();
  if (trimmed === "" || trimmed.includes("@")) return null;
  const [first = ""] = trimmed.split(/\s+/);
  if (first === "") return null;
  const key = first.toLowerCase().replace(/[^a-z]+/g, "");
  if (key === "" || NON_PERSONAL_FIRST_TOKENS.has(key)) return null;
  return first;
}

export function staffGreeting(timeOfDay: string, displayName: string): string {
  const name = greetingName(displayName);
  return name === null ? `${timeOfDay}.` : `${timeOfDay}, ${name}.`;
}

const PRACTICE_TZ = "America/New_York";

const NY_CLOCK = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: PRACTICE_TZ,
});

const NY_DATE = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  timeZone: PRACTICE_TZ,
});

const MORNING_START = 5 * 60 + 30;

// Practice-local clock: the front desk reads this in Tampa.
export function timeOfDayGreeting(now: Date): string {
  const [hour, minute] = NY_CLOCK.format(now).split(":").map(Number);
  const minutes = hour * 60 + minute;
  if (minutes >= MORNING_START && minutes < 12 * 60) return "Good morning";
  if (minutes >= 12 * 60 && minutes < 17 * 60) return "Good afternoon";
  return "Good evening";
}

/** The practice's date, as Home's header reads it. */
export function practiceDateLine(now: Date): string {
  return NY_DATE.format(now);
}
