// Staff-facing language the portal can prove. Home greeting, Help, and
// Notification copy live here so tests can lock the claims without rendering
// The pages. Do not greet a system label as a person, and
// Do not promise behavior the portal cannot enforce.

export function signInIdentifierField(allowPreviewAlias: boolean) {
  return allowPreviewAlias
    ? ({ label: "Email or username", type: "text", inputMode: undefined } as const)
    : ({ label: "Email", type: "email", inputMode: "email" } as const);
}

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
