import { readdirSync, readFileSync } from "node:fs";

import { isResource } from "@medplum/core";
import type { AccessPolicy } from "@medplum/fhirtypes";

/* The definitions in this folder, as the operator's tools, the local server and the tests read
   them. The files are the reviewed source; nothing is defined anywhere else. */

const HOME = new URL("../", import.meta.url);

function readJsonFile(path: string): unknown {
  const contents: unknown = JSON.parse(readFileSync(new URL(path, HOME), "utf8"));
  return contents;
}

const jsonFiles = (folder: string): readonly string[] =>
  readdirSync(new URL(folder, HOME))
    .filter((file) => file.endsWith(".json"))
    .toSorted((a, b) => a.localeCompare(b))
    .map((file) => `${folder}${file}`);

/** Every access policy, by the name of the identity or role it is for. */
export function readPolicies(): ReadonlyMap<string, AccessPolicy> {
  return new Map(
    jsonFiles("policies/").map((path) => {
      const policy = readJsonFile(path);
      if (!isResource<AccessPolicy>(policy, "AccessPolicy") || policy.name === undefined) {
        throw new TypeError(`${path} is not an access policy`);
      }
      return [policy.name, policy];
    }),
  );
}
