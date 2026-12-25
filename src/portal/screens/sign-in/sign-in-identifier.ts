// Staff-facing language the portal can prove. Home greeting, Help, and
// Notification copy live here so tests can lock the claims without rendering
// The pages. Do not greet a system label as a person, and
// Do not promise behavior the portal cannot enforce.

export function signInIdentifierField(allowPreviewAlias: boolean) {
  return allowPreviewAlias
    ? ({ label: "Email or username", type: "text", inputMode: undefined } as const)
    : ({ label: "Email", type: "email", inputMode: "email" } as const);
}
