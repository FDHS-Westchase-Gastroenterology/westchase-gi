import { connectAs } from "@/platform/medplum/clients";
import { MedplumConnection } from "@/platform/medplum/connection";
import { FhirReader } from "@/platform/medplum/search";
import { medplumBaseUrl } from "@/platform/medplum/settings";
import { accessStateOf, readMembers, toStaffAccess } from "@/platform/session/member";
import type { Member } from "@/platform/session/member";
import { table } from "@/platform/store/stores";

import { agrees } from "../../medplum/importer/compare";
import { importAll } from "../../medplum/importer/import";
import { sourceFrom } from "../../medplum/importer/source";
import type { LocalMedplum } from "../../medplum/local/server";
import { readPolicies, readSettings } from "../../medplum/operator/definitions";
import { deploy, openWrites } from "../../medplum/operator/deploy";
import { OperatorServer } from "../../medplum/operator/server";
import { exportPractice, generatePractice } from "../demo-data/practice.mjs";
import { SIGN_IN } from "./settings";

/* Fills the Medplum on this computer with the fictional practice, the way a real project is
   filled: its definitions are deployed, the practice's records are imported from the tables of the
   former portal, and writes open once everything agrees. */

interface Practice {
  readonly profile: string;
  readonly seed: string;
  readonly now: Date;
}

/** Everybody on the fictional staff finishes setting up a sign-in. */
async function enrollStaff(server: LocalMedplum, now: Date): Promise<number> {
  const members = await readMembers(new FhirReader(await connectAs("members")));
  const active = members.filter((member) => member.active);
  const policies = await server.admin.searchType("AccessPolicy", "_count=100");
  const policyFor = ({ role }: Member) => {
    const name = role === "admin" ? "portal-administrator" : "staff";
    return policies.find((policy) => policy.name === name)?.id;
  };
  await Promise.all(
    active.map(async (member) => {
      await server.accounts.enroll({
        memberId: member.id,
        email: member.email,
        name: member.displayName,
        password: SIGN_IN.password,
        policyId: policyFor(member),
      });
      const state = { ...accessStateOf(member), change: null, onboardedAt: now.toISOString() };
      const { id, meta } = member.access;
      const access = toStaffAccess(member.id, state, member.access);
      await server.admin.updateResource({ ...access, id, meta });
    }),
  );
  return active.length;
}

/** Fills an empty server, and leaves its credentials in this process's settings. */
export async function openPractice(
  server: LocalMedplum,
  { profile, seed, now }: Practice,
): Promise<{ readonly requests: number; readonly patients: number; readonly staff: number }> {
  const baseUrl = medplumBaseUrl();
  const { projectId } = server.accounts;
  await server.admin.createResource(
    { resourceType: "Project", id: projectId, name: "Fictional", ...readSettings().project },
    { assignedId: true },
  );
  const operator = OperatorServer.withToken(baseUrl, server.tokenWith(undefined));
  await deploy({
    server: operator,
    projectId,
    practiceName: "Westchase Gastroenterology (fictional)",
    keep: (name, value) => {
      process.env[name] = value;
    },
    now,
  });
  const at = now.getTime();
  const source = sourceFrom(exportPractice(generatePractice({ seed, now: at, profile }), at));
  const findings = await importAll({
    connection: new MedplumConnection({
      baseUrl,
      accessToken: server.tokenWith(readPolicies().get("importer")),
      send: async (input, init) => server.handle(new Request(input, init)),
    }),
    source,
    totals: table("telemetry"),
    now,
    tell: () => undefined,
  });
  const wrong = findings.filter((finding) => !agrees(finding));
  if (wrong.length > 0) {
    throw new Error(
      `The fictional practice did not arrive whole: ${wrong.map(({ subject }) => subject).join(", ")}`,
    );
  }
  await openWrites(operator.inProject(projectId));
  return {
    requests: source.rows("requests").length,
    patients: source.rows("patients").length,
    staff: await enrollStaff(server, now),
  };
}
