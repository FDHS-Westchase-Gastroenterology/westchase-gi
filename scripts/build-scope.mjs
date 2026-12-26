/**
 * Decides whether `npm run gates` needs its build. A checkout that changes only documentation and
 * workflow files builds the same app as the trunk it left, and CI `quality` builds every pull
 * request whatever this says.
 */
import { execFileSync } from "node:child_process";

/** The branches pull requests merge into. One that is gone is passed over. */
const TRUNKS = ["origin/main", "origin/portal/appointment-workflow-experience"];

/** `next build` type-checks every TypeScript file, wherever it is. */
function isBuildInput(file) {
  return !/^(?:\.github\/|docs\/|[^/]+\.md$)/u.test(file) || /\.[cm]?tsx?$/u.test(file);
}

/** Every file that differs from `trunk` where this checkout left it, committed or not. */
function changedFiles(cwd, trunk) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const base = git("merge-base", "HEAD", trunk).trim();
  // Without rename detection, a file moved out of src/ still counts under its old name.
  const tracked = git("diff", "--name-only", "--no-renames", "-z", base);
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z");
  return `${tracked}${untracked}`.split("\0").filter((file) => file !== "");
}

/**
 * Returns the trunk this checkout differs from in documentation and workflow files alone, or null
 * when the build has to run: something else changed, nothing did, or git cannot tell.
 */
export function trunkWithSameBuild(cwd, trunks = TRUNKS) {
  const same = trunks.find((trunk) => {
    try {
      const files = changedFiles(cwd, trunk);
      return files.length > 0 && !files.some(isBuildInput);
    } catch {
      return false;
    }
  });
  return same ?? null;
}
