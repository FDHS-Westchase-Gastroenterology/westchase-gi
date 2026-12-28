import { runCommandLine } from "./commands";

const isDone = await runCommandLine(process.argv.slice(2), (line) => {
  console.log(line);
});
process.exitCode = isDone ? 0 : 1;
