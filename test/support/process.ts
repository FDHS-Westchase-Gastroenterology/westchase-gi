import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach } from "node:test";

/* Process-level test hygiene: restoring environment mutations and removing temporary folders. */

/** Asserts that the environment variable named at the start of `message` is defined. */
export function requireEnv(message: `${string} must name ${string}`): string {
  const value = process.env[message.slice(0, message.indexOf(" "))];
  if (value === undefined) throw new Error(message);
  return value;
}

/** Restores `process.env` to its saved snapshot on each `hook` run; returns a snapshot refresher. */
export function preserveEnv(hook: typeof afterEach = afterEach): () => void {
  let saved = { ...process.env };
  hook(() => {
    for (const name of Object.keys(process.env)) {
      if (!(name in saved)) Reflect.deleteProperty(process.env, name);
    }
    Object.assign(process.env, saved);
  });
  return () => {
    saved = { ...process.env };
  };
}

/** Loads `NAME=VALUE` lines from a credential file into `process.env`. */
export function adoptEnvFile(file: string): void {
  for (const line of readFileSync(file, "utf8").trim().split("\n")) {
    const [name, value] = line.split("=");
    process.env[name] = value;
  }
}

/** Creates a temporary folder and removes it when `onDone` runs (default: suite `after`). */
export function tempDir(prefix: string, onDone: (cleanup: () => void) => void = after): string {
  const folder = mkdtempSync(join(tmpdir(), prefix));
  onDone(() => {
    rmSync(folder, { recursive: true, force: true });
  });
  return folder;
}

/** Runs `work` inside a fresh temporary folder and removes it on return or throw. */
export function withTempDir<T>(prefix: string, work: (folder: string) => T): T {
  const folder = mkdtempSync(join(tmpdir(), prefix));
  try {
    return work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
