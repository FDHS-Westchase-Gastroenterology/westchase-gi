/**
 * Remembers which `npm run gates` checks passed on which inputs, so a check whose inputs are byte
 * for byte the ones it passed on does not run again, in this worktree or any other of this clone.
 *
 * Only a pass is remembered, and only when the inputs did not change while the check ran. When git
 * cannot list the files, or a record cannot be read or written, the check runs. CI never reads these records.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const KEEP_MS = 14 * 24 * 60 * 60_000;

/** Ignored by git, yet read by the checks. The hidden lockfile states what npm installed. */
const IGNORED_INPUTS = [
  ".env",
  ".env.local",
  ".env.production",
  ".env.production.local",
  ".env.test",
  ".env.test.local",
  "node_modules/.package-lock.json",
];

/** The variables a check can depend on. Others differ between terminals and change no result. */
const INPUT_VARIABLE =
  /^(?:CI|TZ|LANG|LC_\w+|(?:NEXT|NODE|APP|MEDPLUM|WGI|PORTAL|SESSION|SETUP|INTAKE|WORKFLOW|RATE_LIMIT|TRUSTED_PROXY|SES|AWS|REACT_DOCTOR|OXLINT|OXFMT|TURBOPACK|BROWSERSLIST)_?\w*)$/u;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  });

/** The content, kind and executable bit of one path, or "absent". */
function fingerprint(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return "absent";
  if (stat.isSymbolicLink()) return `link ${readlinkSync(path)}`;
  if (!stat.isFile()) return "directory";
  return `${stat.mode & 0o111 ? "executable" : "file"} ${sha256(readFileSync(path))}`;
}

/** Every file git tracks or would add, and the ignored inputs, as [path, fingerprint] pairs. */
function snapshot(cwd) {
  const listed = git(cwd, "ls-files", "-z", "--cached", "--others", "--exclude-standard");
  const files = [...new Set([...listed.split("\0").filter(Boolean), ...IGNORED_INPUTS])].toSorted();
  return files.map((file) => [file, fingerprint(join(cwd, file))]);
}

/** What the checks share besides files: the runtime and the variables that reach them. */
function surroundings(env) {
  const variables = Object.entries(env)
    .filter(([name]) => INPUT_VARIABLE.test(name))
    .toSorted(([a], [b]) => (a < b ? -1 : 1));
  return [process.version, process.platform, process.arch, variables];
}

/** Resolves to null whatever goes wrong, because the answer to any doubt is to run the check. */
function attempt(action) {
  try {
    return action();
  } catch {
    return null;
  }
}

/**
 * Opens the records of the clone that holds `cwd`. A gate is `{ name, command, args, reads }`;
 * `reads(file)` is false for a file that cannot change its result, and is optional.
 *
 * @param {string} cwd
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function openPasses(cwd, env = process.env) {
  const directory = attempt(() =>
    join(resolve(cwd, git(cwd, "rev-parse", "--git-common-dir").trim()), "gate-passes"),
  );
  const around = surroundings(env);

  const keyFor = (gate, files) => {
    const read = files.filter(([file]) => gate.reads?.(file) ?? true);
    const command = [gate.command.replace(cwd, "."), gate.args];
    return `${gate.name.replaceAll(/\W+/gu, "-")}-${sha256(JSON.stringify([command, around, read]))}`;
  };

  const before = attempt(() => snapshot(cwd));

  return {
    /** When this gate passed on exactly these inputs, as a Date, or null if it has to run. */
    passedAt(gate) {
      if (directory === null || before === null) return null;
      return attempt(() => statSync(join(directory, keyFor(gate, before))).mtime);
    },

    /** Records the gates that just passed, except any whose inputs changed since `openPasses`. */
    record(gates) {
      const after = attempt(() => snapshot(cwd));
      if (directory === null || before === null || after === null) return;
      attempt(() => {
        mkdirSync(directory, { recursive: true });
        for (const name of readdirSync(directory)) {
          const path = join(directory, name);
          if (Date.now() - statSync(path).mtimeMs > KEEP_MS) rmSync(path);
        }
        for (const gate of gates) {
          const key = keyFor(gate, before);
          if (key === keyFor(gate, after)) writeFileSync(join(directory, key), "");
        }
      });
    },
  };
}
