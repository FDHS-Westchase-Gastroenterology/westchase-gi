import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { SettingsCommand } from "@/domains/scheduling/contract/settings-contracts";
import { learnVersion, withVersion } from "@/portal/screens/settings/shared/part-versions";
import type { PartVersions } from "@/portal/screens/settings/shared/part-versions";

const PROVIDER = "1f0c7a52-3c40-4b27-9f1e-2f1f6f2b7d01";
const OTHER = "1f0c7a52-3c40-4b27-9f1e-2f1f6f2b7d02";

function types(expectedVersion: string, id = PROVIDER): SettingsCommand {
  return { kind: "set_provider_types", id, expectedVersion, typeIds: [] };
}

function versionOf(command: SettingsCommand): string | null {
  return "expectedVersion" in command ? command.expectedVersion : null;
}

/** Sends a command the page would build on `shown`, and answers it. */
function send(known: Map<string, PartVersions>, shown: string, answered: string): string | null {
  const sent = withVersion(types(shown), known);
  learnVersion(known, sent, answered);
  return versionOf(sent);
}

void describe("the version a quick run of settings changes builds on", () => {
  void it("follows this page's own answers while the page is behind", () => {
    const known = new Map<string, PartVersions>();
    assert.equal(send(known, "a", "b"), "a");
    assert.equal(send(known, "a", "c"), "b");
    assert.equal(versionOf(withVersion(types("b"), known)), "c");
    assert.equal(versionOf(withVersion(types("c"), known)), "c");
  });

  void it("takes a version it never saw from the page, whatever it looks like", () => {
    const known = new Map<string, PartVersions>();
    send(known, "9", "10");
    assert.equal(versionOf(withVersion(types("11"), known)), "11");
    assert.equal(versionOf(withVersion(types("2"), known)), "2");
  });

  void it("keeps every part and every person apart", () => {
    const known = new Map<string, PartVersions>();
    send(known, "1", "2");
    assert.equal(versionOf(withVersion(types("1", OTHER), known)), "1");
    const retire: SettingsCommand = {
      kind: "retire_provider",
      id: PROVIDER,
      expectedVersion: "1",
    };
    assert.equal(versionOf(withVersion(retire, known)), "1");
  });

  void it("leaves a command that builds on nothing alone", () => {
    const known = new Map<string, PartVersions>();
    const add: SettingsCommand = {
      kind: "add_provider",
      name: "Dr. Fictional",
      credentials: null,
      hours: [],
    };
    learnVersion(known, add, "1");
    assert.equal(known.size, 0);
    assert.equal(withVersion(add, known), add);
  });
});
