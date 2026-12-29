import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

import { isResource } from "@medplum/core";
import { readJson } from "@medplum/definitions";
import type {
  AccessPolicy,
  Bundle,
  CodeSystem,
  ElementDefinition,
  Extension,
  Project,
  Questionnaire,
  Resource,
  StructureDefinition,
} from "@medplum/fhirtypes";
import { z } from "zod";

import { extensionUrl, wgi } from "@/platform/medplum/names";

/* The definitions in this folder, as the operator's tools, the local server and the tests read
   them. The files are the reviewed source; nothing is defined anywhere else. They are written in
   the practice's own short form, and become FHIR resources here. */

const HOME = new URL("../", import.meta.url);
const FHIR_VERSION = "4.0.1";

const readText = (path: string): string => readFileSync(new URL(path, HOME), "utf8");

function readJsonFile(path: string): unknown {
  const contents: unknown = JSON.parse(readText(path));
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

const VALUE_KINDS = [
  "boolean",
  "code",
  "date",
  "decimal",
  "instant",
  "integer",
  "Reference",
  "string",
] as const;
type ValueKind = (typeof VALUE_KINDS)[number];

const extensionSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9-]*$/u),
  /** The resource and data types it may be on. */
  on: z.array(z.string()).min(1),
  value: z.enum(VALUE_KINDS).optional(),
  parts: z.record(z.string(), z.enum(VALUE_KINDS)).optional(),
  means: z.string().min(1),
});
export type ExtensionRule = z.infer<typeof extensionSchema>;

const terminologySchema = z.strictObject({
  system: z.string(),
  title: z.string(),
  /** Whether these are all of its codes. The others are lists that live in the code. */
  complete: z.boolean(),
  codes: z.record(z.string(), z.string()),
});
export type Terminology = z.infer<typeof terminologySchema>;

const profileSchema = z.strictObject({
  name: z.string(),
  type: z.enum([
    "Appointment",
    "AuditEvent",
    "Basic",
    "ChargeItem",
    "Communication",
    "DocumentReference",
    "QuestionnaireResponse",
    "Slot",
    "Task",
  ]),
  means: z.string(),
  rules: z.array(z.strictObject({ key: z.string(), rule: z.string(), expression: z.string() })),
});
type ProfileRule = z.infer<typeof profileSchema>;

const settingsSchema = z.strictObject({
  server: z.strictObject({
    registerEnabled: z.boolean(),
    saveAuditEvents: z.boolean(),
    logAuditEvents: z.boolean(),
  }),
  project: z.strictObject({
    strictMode: z.boolean(),
    features: z.array(z.literal("transaction-bundles")),
    setting: z.array(z.strictObject({ name: z.string(), valueBoolean: z.boolean() })),
  }),
  portal: z.strictObject({
    accessTokenLifetime: z.string(),
    refreshTokenLifetime: z.string(),
  }),
});
export type Settings = z.infer<typeof settingsSchema>;

const manifestSchema = z.strictObject({
  version: z.string(),
  server: z.strictObject({ version: z.string(), image: z.string() }),
  canonical: z.string(),
  digest: z.string(),
});
export type Manifest = z.infer<typeof manifestSchema>;

export const readExtensions = (): readonly ExtensionRule[] =>
  z.array(extensionSchema).parse(readJsonFile("definitions/extensions.json"));

export const readTerminology = (): readonly Terminology[] =>
  z.array(terminologySchema).parse(readJsonFile("definitions/terminology.json"));

export const readProfiles = (): readonly ProfileRule[] =>
  z.array(profileSchema).parse(readJsonFile("definitions/profiles.json"));

/** The search parameters this app relies on, by type. Each one is the server's own. */
export const readSearches = (): Readonly<Record<string, readonly string[]>> =>
  z.record(z.string(), z.array(z.string())).parse(readJsonFile("definitions/searches.json"));

export const readSettings = (): Settings => settingsSchema.parse(readJsonFile("settings.json"));

export const readManifest = (): Manifest => manifestSchema.parse(readJsonFile("manifest.json"));

function readQuestionnaires(): readonly Questionnaire[] {
  return z
    .array(z.unknown())
    .parse(readJsonFile("definitions/questionnaires.json"))
    .map((questionnaire) => {
      if (!isResource<Questionnaire>(questionnaire, "Questionnaire")) {
        throw new TypeError("questionnaires.json holds something else");
      }
      return questionnaire;
    });
}

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The same text for the same content, in whatever order its members were written. */
export function canonicalJson(content: unknown): string {
  return JSON.stringify(content, (_key, value: unknown) =>
    isPlain(value)
      ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  );
}

/**
 * What every definition and setting comes to. It does not depend on how the files are laid out,
 * only on what they say, so formatting one changes nothing.
 */
export function definitionsDigest(): string {
  const files = [...jsonFiles("definitions/"), ...jsonFiles("policies/"), "settings.json"];
  const digest = createHash("sha256");
  for (const file of files) {
    digest.update(`${file}\n${canonicalJson(readJsonFile(file))}\n`);
  }
  return digest.digest("hex");
}

const definedHere = { status: "active", publisher: "Westchase Gastroenterology" } as const;

function valueElements(
  path: string,
  kind: ValueKind | undefined,
  url: string,
): ElementDefinition[] {
  return [
    { id: `${path}.url`, path: `${path}.url`, fixedUri: url },
    {
      id: `${path}.value[x]`,
      path: `${path}.value[x]`,
      ...(kind === undefined ? { max: "0" } : { min: 1, type: [{ code: kind }] }),
    },
  ];
}

function toExtensionDefinition(rule: ExtensionRule): StructureDefinition {
  const { name, on, value, parts, means } = rule;
  const url = extensionUrl(name);
  return {
    resourceType: "StructureDefinition",
    url,
    name: name.replaceAll(/(?:^|-)([a-z0-9])/gu, (_match, letter: string) => letter.toUpperCase()),
    ...definedHere,
    description: means,
    fhirVersion: FHIR_VERSION,
    kind: "complex-type",
    abstract: false,
    context: on.map((expression) => ({ type: "element", expression })),
    type: "Extension",
    baseDefinition: "http://hl7.org/fhir/StructureDefinition/Extension",
    derivation: "constraint",
    differential: {
      element: [
        { id: "Extension", path: "Extension", definition: means },
        ...Object.entries(parts ?? {}).flatMap(([part, kind]) => {
          const id = `Extension.extension:${part}`;
          return [
            { id, path: "Extension.extension", sliceName: part },
            ...valueElements("Extension.extension", kind, extensionUrl(part)).map((element) => ({
              ...element,
              id: element.id?.replace("Extension.extension", id),
            })),
          ];
        }),
        ...valueElements("Extension", value, url),
      ],
    },
  };
}

export function readFhirBundle(file: string): Bundle {
  const contents: unknown = readJson(file);
  if (!isResource<Bundle>(contents, "Bundle")) throw new TypeError(`${file} is not a bundle`);
  return contents;
}

const BASES = "fhir/r4/profiles-resources.json";
let bases: ReadonlyMap<string, StructureDefinition> | null = null;

/** FHIR's own definition of a resource type. */
function baseOf(type: string): StructureDefinition {
  bases ??= new Map(
    (readFhirBundle(BASES).entry ?? []).flatMap(({ resource }) =>
      isResource<StructureDefinition>(resource, "StructureDefinition")
        ? [[resource.type, resource] as const]
        : [],
    ),
  );
  const base = bases.get(type);
  if (base === undefined) throw new TypeError(`FHIR has no ${type}`);
  return base;
}

/** What the server checks of an element, without the prose around it. */
const checked = (element: ElementDefinition): ElementDefinition => ({
  id: element.id,
  path: element.path,
  short: element.short,
  definition: element.short ?? element.path,
  min: element.min,
  max: element.max,
  base: element.base,
  contentReference: element.contentReference,
  type: element.type,
  constraint: element.constraint?.map(({ key, severity, human, expression, source }) => ({
    key,
    severity,
    human,
    expression,
    source,
  })),
  binding: element.binding,
});

/**
 * A profile, whole. The server validates against the snapshot alone, so this is FHIR's own
 * definition of the type with the practice's rules on its root.
 */
export function toProfile({ name, type, means, rules }: ProfileRule): StructureDefinition {
  const base = baseOf(type);
  const url = extensionUrl(name);
  const [root, ...elements] = base.snapshot?.element ?? [];
  const constraint = rules.map(({ key, rule, expression }) => ({
    key,
    severity: "error" as const,
    human: rule,
    expression,
    source: url,
  }));
  return {
    resourceType: "StructureDefinition",
    url,
    name: name.replaceAll(/(?:^|-)([a-z0-9])/gu, (_match, letter: string) => letter.toUpperCase()),
    ...definedHere,
    description: means,
    fhirVersion: FHIR_VERSION,
    kind: "resource",
    abstract: false,
    type,
    baseDefinition: base.url,
    derivation: "constraint",
    snapshot: {
      element: [
        { ...checked(root), constraint: [...(root.constraint ?? []), ...constraint] },
        ...elements.map((element) => checked(element)),
      ],
    },
    differential: { element: [{ id: type, path: type, constraint }] },
  };
}

function toCodeSystem({ system, title, complete, codes }: Terminology): CodeSystem {
  return {
    resourceType: "CodeSystem",
    url: wgi(system),
    name: system.replaceAll(/(?:^|-)([a-z])/gu, (_match, letter: string) => letter.toUpperCase()),
    title,
    ...definedHere,
    content: complete ? "complete" : "not-present",
    ...(complete
      ? { concept: Object.entries(codes).map(([code, display]) => ({ code, display })) }
      : {}),
  };
}

/** Which profile the server holds every record of a type to, whoever writes it. */
export const defaultProfiles = (): NonNullable<Project["defaultProfile"]> =>
  readProfiles().map(({ type, name }) => ({ resourceType: type, profile: [extensionUrl(name)] }));

type Definition = CodeSystem | Questionnaire | StructureDefinition;

/** Everything that is deployed as a resource of its own and found by its canonical URL. */
export const allDefinitions = (): readonly Definition[] => [
  ...readTerminology().map((terminology) => toCodeSystem(terminology)),
  ...readExtensions().map((rule) => toExtensionDefinition(rule)),
  ...readProfiles().map((rule) => toProfile(rule)),
  ...readQuestionnaires(),
];

/** The extensions that tie the practice revision to the definitions it was deployed with. */
export const deployedWith = (
  { version, digest }: Pick<Manifest, "digest" | "version">,
  at: Date,
): Extension[] => [
  { url: extensionUrl("definitions-version"), valueString: version },
  { url: extensionUrl("definitions-digest"), valueString: digest },
  { url: extensionUrl("deployed-at"), valueInstant: at.toISOString() },
];

/** A definition as two servers would agree on it, without what each server adds. */
export function essence(resource: Resource): string {
  const { id: _id, meta: _meta, ...rest } = resource;
  return canonicalJson(rest);
}
