import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import {
  disposeRequest,
  previewRetention,
  setLegalHold,
} from "@/domains/requests/server/retention";
import type { RetentionResult } from "@/domains/requests/server/retention";
import { admitAdministrator } from "@/domains/staff/server/management";
import { connectAs, credentialNames } from "@/platform/medplum/clients";
import { FhirReader } from "@/platform/medplum/search";
import { medplumBaseUrl, requiredSetting, setting } from "@/platform/medplum/settings";

import { importExport, inspectExport, reconcileExport } from "../importer/move";
import { runCanary } from "./canary";
import { definitionsDigest, readManifest, readSettings } from "./definitions";
import {
  deploy,
  grant,
  holdWrites,
  ON_CALL,
  openWrites,
  rehearse,
  revoke,
  STANDING,
} from "./deploy";
import type { Keep, Outcome } from "./deploy";
import { checkConfiguration, findDrift, probeAuditing, probeServer } from "./drift";
import type { Findings } from "./drift";
import { OperatorServer } from "./server";

/* What an operator can ask for, by name. Nothing here prints a credential, a name or an address:
   a report says which definitions, identities and record ids it is about. */

const HELP = `The practice's Medplum project

npm run medplum -- <command>

Definitions
  manifest                       Write the digest of medplum/ into medplum/manifest.json
  new-project --name NAME        Make an empty project and print its id
  deploy --credentials FILE      Bring the project to what medplum/ says. A first deployment
         [--practice NAME]       writes each new credential to FILE, which must not exist yet
         [--dry-run]             Only say what would change
  check [--hold]                 Compare the project and the server with medplum/. With --hold,
        [--server-config FILE]   hold writes when they differ
  canary                         Prove in a project of its own that a failed command leaves nothing

Access
  hold                           Hold every write of the portal and its jobs
  open                           Check the project, and open writes when nothing differs
  grant IDENTITY --credentials FILE    Let an identity in, with a new secret
  revoke NAME                    End the access of an identity or of an unknown client
  administrator --email E --name N     Invite the first administrator, or let the only one start over

The former portal's records (DIR is an export of its database)
  inspect DIR                    Read the export and try the import inside this process
  import DIR                     Fill the project as importer while writes are held, or go on with
                                 an import that stopped, and compare the two
  reconcile DIR                  Only compare the project with the export

Records (as records-custodian, for the administrator with the id ADMIN)
  retention                      What the retention rules would apply to today, by id
  hold-request ID --admin ADMIN --reason TEXT       Place a legal hold
  release-request ID --admin ADMIN --reason TEXT    Release it
  dispose-request ID --admin ADMIN --authorization REF   Empty a request before its time

Settings: APP_ENV, MEDPLUM_BASE_URL and MEDPLUM_PROJECT_ID; MEDPLUM_OPERATOR_EMAIL, _PASSWORD and _CODE for
the server's administrator; the credentials of the identity a command works as.
`;

const OPTIONS = {
  admin: { type: "string" },
  authorization: { type: "string" },
  credentials: { type: "string" },
  "dry-run": { type: "boolean" },
  email: { type: "string" },
  hold: { type: "boolean" },
  name: { type: "string" },
  practice: { type: "string" },
  reason: { type: "string" },
  "server-config": { type: "string" },
} as const;

/** Something the operator has to do differently. Its message is for them. */
class Misuse extends Error {
  override readonly name = "Misuse";
}

export type Print = (line: string) => void;

const parse = (args: readonly string[]) =>
  parseArgs({ args: [...args], options: OPTIONS, allowPositionals: true });
type Values = ReturnType<typeof parse>["values"];

interface Request {
  /** What the command is about: an identity or a record. */
  readonly subject: string | undefined;
  readonly values: Values;
  readonly print: Print;
}

function needed(value: string | undefined, name: string): string {
  if (value === undefined || value === "") throw new Misuse(`This command needs ${name}`);
  return value;
}

/** Runs something as the server's administrator, and ends the sign-in whatever came of it. */
async function asOperator<Result>(
  work: (server: OperatorServer) => Promise<Result>,
): Promise<Result> {
  const server = await OperatorServer.signIn(medplumBaseUrl(), {
    email: requiredSetting("MEDPLUM_OPERATOR_EMAIL"),
    password: requiredSetting("MEDPLUM_OPERATOR_PASSWORD"),
    code: setting("MEDPLUM_OPERATOR_CODE"),
  });
  try {
    return await work(server);
  } finally {
    await server.signOut();
  }
}

const projectId = () => requiredSetting("MEDPLUM_PROJECT_ID");
const asProject = async <Result>(
  work: (server: OperatorServer) => Promise<Result>,
): Promise<Result> => asOperator(async (server) => work(server.inProject(projectId())));

/** Writes credentials to a new file that only its owner can read. */
function credentialFile(path: string): Keep {
  if (existsSync(path)) throw new Misuse(`${path} exists already`);
  writeFileSync(path, "", { flag: "wx", mode: 0o600 });
  return (name, value) => {
    appendFileSync(path, `${name}=${value}\n`);
  };
}

function describeOutcome(outcome: Outcome, print: Print): void {
  const parts = [
    ["created", outcome.created],
    ["changed", outcome.changed],
    ["removed", outcome.removed],
  ] as const;
  for (const [word, labels] of parts) {
    for (const label of labels.toSorted()) print(`${word} ${label}`);
  }
  if (parts.every(([, labels]) => labels.length === 0)) print("nothing to change");
}

function report(findings: Findings, print: Print): boolean {
  for (const finding of findings) print(`differs: ${finding}`);
  if (findings.length === 0) print("as medplum/ says");
  return findings.length === 0;
}

async function findEverything(server: OperatorServer, file: string | undefined) {
  const now = new Date();
  const [{ findings, isHeld }, probed, audited] = await Promise.all([
    findDrift(server, projectId(), now),
    probeServer(medplumBaseUrl()),
    probeAuditing(server, projectId(), now),
  ]);
  const configured =
    file === undefined ? [] : checkConfiguration(JSON.parse(readFileSync(file, "utf8")));
  return { findings: [...findings, ...probed, ...audited, ...configured], isHeld };
}

async function check({ values, print }: Request): Promise<boolean> {
  const inspect = async (server: OperatorServer) => {
    const { findings, isHeld } = await findEverything(server, values["server-config"]);
    const isClean = report(findings, print);
    if (!isClean && values.hold === true && !isHeld) {
      const since = await holdWrites(server.inProject(projectId()), new Date());
      print(`writes are held since ${since}`);
    }
    return isClean;
  };
  if (setting("MEDPLUM_OPERATOR_EMAIL") !== null) return asOperator(inspect);
  const names = credentialNames("definitions-check");
  const server = await OperatorServer.signIn(medplumBaseUrl(), {
    clientId: requiredSetting(names.clientId),
    clientSecret: requiredSetting(names.clientSecret),
  });
  return inspect(server);
}

async function deployHere({ values, print }: Request): Promise<boolean> {
  const isRehearsal = values["dry-run"] === true;
  const keep: Keep = isRehearsal
    ? () => undefined
    : credentialFile(needed(values.credentials, "--credentials"));
  await asOperator(async (server) => {
    const deployment = {
      server,
      projectId: projectId(),
      practiceName: values.practice ?? "Westchase Gastroenterology",
      keep,
      now: new Date(),
    };
    describeOutcome(await (isRehearsal ? rehearse(deployment) : deploy(deployment)), print);
  });
  return true;
}

async function open({ values, print }: Request): Promise<boolean> {
  return asOperator(async (server) => {
    const { findings } = await findEverything(server, values["server-config"]);
    if (!report(findings, print)) {
      print("writes stay as they are");
      return false;
    }
    await openWrites(server.inProject(projectId()));
    print("writes are open");
    return true;
  });
}

async function grantAccess({ subject, values, print }: Request): Promise<boolean> {
  const identity = [...STANDING, ...ON_CALL].find((name) => name === subject);
  if (identity === undefined) {
    throw new Misuse(`Name one of ${[...STANDING, ...ON_CALL].join(", ")}`);
  }
  const keep = credentialFile(needed(values.credentials, "--credentials"));
  await asOperator(async (server) => grant({ server, projectId: projectId(), keep }, identity));
  print(`${identity} is let in`);
  return true;
}

function reportRetention(result: RetentionResult, print: Print): boolean {
  if (!result.ok) print(`refused: ${result.code}`);
  else print(result.changed ? "done" : "it was so already");
  return result.ok;
}

async function holdRequest({ subject, values, print }: Request, held: boolean) {
  const result = await setLegalHold(needed(values.admin, "--admin"), {
    requestId: needed(subject, "a request id"),
    held,
    reason: needed(values.reason, "--reason"),
  });
  return reportRetention(result, print);
}

const COMMANDS: Readonly<Record<string, (request: Request) => Promise<boolean> | boolean>> = {
  manifest({ print }) {
    const digest = definitionsDigest();
    const file = new URL("../manifest.json", import.meta.url);
    writeFileSync(file, `${JSON.stringify({ ...readManifest(), digest }, null, 2)}\n`);
    print(digest);
    return true;
  },
  async "new-project"({ values, print }) {
    const name = needed(values.name, "--name");
    const { project } = readSettings();
    const { id } = await asOperator(async (server) =>
      server.create({ resourceType: "Project", name, ...project }),
    );
    print(id);
    return true;
  },
  deploy: deployHere,
  check,
  async canary({ print }) {
    const findings = await asOperator(async (server) => runCanary(medplumBaseUrl(), server));
    for (const finding of findings) print(`failed: ${finding}`);
    if (findings.length === 0) print("every failed command left nothing behind");
    return findings.length === 0;
  },
  async hold({ print }) {
    const since = await asProject(async (server) => holdWrites(server, new Date()));
    print(`writes are held since ${since}`);
    return true;
  },
  open,
  grant: grantAccess,
  async revoke({ subject, print }) {
    const name = needed(subject, "the name of an identity or client");
    const wasThere = await asProject(async (server) => revoke(server, name));
    print(wasThere ? `${name} has no access` : `there is no client ${name}`);
    return true;
  },
  async administrator({ values, print }) {
    const result = await admitAdministrator({
      email: needed(values.email, "--email"),
      displayName: needed(values.name, "--name"),
    });
    print(result.ok ? "the account worker sends the link next" : `refused: ${result.code}`);
    return result.ok;
  },
  inspect: async ({ subject, print }) => inspectExport(needed(subject, "a folder"), print),
  import: async ({ subject, print }) => importExport(needed(subject, "a folder"), print),
  reconcile: async ({ subject, print }) => reconcileExport(needed(subject, "a folder"), print),
  async retention({ print }) {
    const reader = new FhirReader(await connectAs("records-custodian"));
    const { unconverted, converted, held, unclassified, audits } = await previewRetention(
      reader,
      new Date(),
    );
    const lists = { unconverted, converted, held, unclassified };
    for (const [name, ids] of Object.entries(lists)) {
      print(`${name}: ${ids.length === 0 ? "none" : ids.join(" ")}`);
    }
    print(`audit entries older than six years: ${audits}`);
    return true;
  },
  "hold-request": async (request) => holdRequest(request, true),
  "release-request": async (request) => holdRequest(request, false),
  async "dispose-request"({ subject, values, print }) {
    const result = await disposeRequest(needed(values.admin, "--admin"), {
      requestId: needed(subject, "a request id"),
      authorization: needed(values.authorization, "--authorization"),
    });
    return reportRetention(result, print);
  },
};

/** Runs one command, and answers whether everything is as it should be. */
export async function runCommandLine(args: readonly string[], print: Print): Promise<boolean> {
  try {
    const { values, positionals } = parse(args);
    const [name = "", subject] = positionals;
    if (!Object.hasOwn(COMMANDS, name)) {
      print(HELP);
      return name === "" || name === "help";
    }
    return await COMMANDS[name]({ subject, values, print });
  } catch (error) {
    print(error instanceof Error ? error.message : "The command failed");
    return false;
  }
}
