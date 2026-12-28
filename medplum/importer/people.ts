import { asJsonString } from "@/platform/json";
import type { CommandActor } from "@/platform/medplum/command";
import type { Author } from "@/platform/session/member";

import type { Crosswalk } from "./crosswalk";
import type { Row } from "./schema";
import type { Source } from "./source";

/* Everybody the former portal says did something. It knew people by their account, by their
   address, or by both, and an address may outlive the account it belonged to. */

/** Whether a name is somebody's address. What the portal's own migrations did is under `.invalid`,
 * a domain nobody can have. */
const isAddress = (name: string) => /^\S+@\S+$/u.test(name) && !name.endsWith(".invalid");
const plain = (name: string) => name.trim().toLowerCase();

/** The author a note or an earlier call names, which older events leave out. */
export const authorOf = ({ meta }: Row<"request_events">) =>
  asJsonString(meta.author_email) ?? "Unknown staff";

/** Every name anything was recorded under. */
function namesIn({ rows }: Source): readonly string[] {
  return [
    ...rows("request_transitions").map((row) => row.actor_email),
    ...rows("request_events").map((row) => authorOf(row)),
    ...rows("staff_request_receipts").map((row) => row.actor_email),
    ...rows("requests").flatMap((row) => row.retention_hold_by ?? []),
    ...rows("patient_revisions").map((row) => row.actor_email),
    ...rows("scheduling_changes").map((row) => row.actor_email),
    ...rows("patient_clinical_records").flatMap((row) => [
      row.author_email,
      ...(row.signed_by_email === null ? [] : [row.signed_by_email]),
    ]),
    ...rows("patient_clinical_revisions").map((row) => row.actor_email),
    ...rows("patient_billing_entries").map((row) => row.actor_email),
    ...rows("audit_log").map((row) => row.actor_email),
  ];
}

export class People {
  /** The staff profile behind an account and behind an address. */
  readonly #byAccount: ReadonlyMap<string, string>;
  readonly #byAddress: ReadonlyMap<string, string>;
  readonly #ids: Crosswalk;
  /** Addresses of people who once worked here and have no account any more. */
  readonly former: readonly string[];

  constructor(source: Source, ids: Crosswalk) {
    const profiles = source.rows("staff_profiles");
    this.#ids = ids;
    this.#byAccount = new Map(profiles.map((profile) => [profile.user_id, profile.id]));
    this.#byAddress = new Map(profiles.map((profile) => [plain(profile.email), profile.id]));
    this.former = [...new Set(namesIn(source).map((name) => plain(name)))]
      .filter((name) => isAddress(name) && !this.#byAddress.has(name))
      .toSorted((a, b) => a.localeCompare(b));
  }

  /** The staff id of whoever has this profile, account or address. */
  idOf(known: string | null): string | null {
    if (known === null) return null;
    const profile = this.#byAccount.get(known) ?? this.#byAddress.get(plain(known)) ?? plain(known);
    return this.#ids.find("Practitioner", profile);
  }

  /** Who did something, as a record of theirs names them. */
  author(account: string | null, address: string | null): Author {
    const id = this.idOf(account) ?? this.idOf(address);
    return id === null ? { email: address ?? "Unknown staff" } : { id };
  }

  /** Who did something, as an event names them. What no person did has the name of a service. */
  actor(account: string | null, address: string): CommandActor {
    const author = this.author(account, address);
    return "id" in author
      ? { kind: "staff", id: author.id }
      : { kind: "service", name: author.email };
  }
}
