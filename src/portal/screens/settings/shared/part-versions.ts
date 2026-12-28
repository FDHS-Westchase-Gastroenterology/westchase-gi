import type { SettingsCommand } from "@/domains/scheduling/contract/settings-contracts";

/* Which version a Settings command builds on. Each part of the practice (a
   provider's profile, hours or types, an office's details, a type, the
   practice itself) has a version of its own. Versions are opaque and say
   nothing about which came first, so this remembers the ones the page's own
   changes replaced: a page still showing one of those is behind, and any other
   version it shows is newer than what its last change was answered with. */

/** The part of an entity each command checks the version of. A new provider has no version
    yet; time off and closed days are rows of their own and check none. */
const PART = {
  add_provider: null,
  set_provider_profile: "profile",
  retire_provider: "profile",
  restore_provider: "profile",
  set_provider_weekly_hours: "hours",
  add_time_off: null,
  remove_time_off: null,
  set_provider_types: "types",
  save_appointment_type: "type",
  reorder_appointment_types: "type",
  set_appointment_type_active: "type",
  delete_appointment_type: "type",
  save_location_details: "details",
  retire_location: "details",
  restore_location: "details",
  add_location_closure: null,
  remove_location_closure: null,
  set_booking_interval: "practice",
} as const satisfies Record<SettingsCommand["kind"], string | null>;

function keyOf(command: SettingsCommand): string | null {
  const part = PART[command.kind];
  return part === null || !("id" in command) || command.id === null
    ? null
    : `${command.id}:${part}`;
}

/** What this page has learned about one part from its own changes. */
export interface PartVersions {
  /** What the last change to it was answered with. */
  readonly latest: string;
  /** Every version that change and the ones before it replaced. */
  readonly replaced: ReadonlySet<string>;
}

function expectedOf(command: SettingsCommand): string | null {
  return "expectedVersion" in command ? command.expectedVersion : null;
}

/** The command on the newest version seen for its part. */
export function withVersion(
  command: SettingsCommand,
  known: ReadonlyMap<string, PartVersions>,
): SettingsCommand {
  const key = keyOf(command);
  const shown = expectedOf(command);
  if (key === null || shown === null || !("expectedVersion" in command)) return command;
  const part = known.get(key);
  return part?.replaced.has(shown) === true
    ? { ...command, expectedVersion: part.latest }
    : command;
}

/** Remembers what an applied command, as it was sent, was answered with. */
export function learnVersion(
  known: Map<string, PartVersions>,
  sent: SettingsCommand,
  answered: string,
): void {
  const key = keyOf(sent);
  if (key === null) return;
  const replaced = new Set(known.get(key)?.replaced);
  const before = expectedOf(sent);
  if (before !== null) replaced.add(before);
  replaced.delete(answered);
  known.set(key, { latest: answered, replaced });
}
