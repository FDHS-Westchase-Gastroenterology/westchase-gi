import { runCommandLine } from "../../medplum/operator/commands";

/** Runs the operator CLI in-process and collects its output lines. */
export async function runOperatorCli(...args: readonly string[]) {
  const lines: string[] = [];
  const isDone = await runCommandLine(args, (line) => {
    lines.push(line);
  });
  return { isDone, lines, text: lines.join("\n") };
}
