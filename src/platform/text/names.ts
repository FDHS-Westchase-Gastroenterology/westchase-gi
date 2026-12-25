/** "Chang" from "Dr. John Chang"; "Ricardo" from "Yanessa Ricardo, APRN". */
export function surnameOf(name: string): string {
  const words = name.split(",")[0].trim().split(/\s+/u);
  return words.at(-1) ?? name;
}

/** "JC" from "Dr. John Chang"; "YR" from "Yanessa Ricardo, APRN". */
export function initialsOf(name: string): string {
  const words = name
    .split(",")[0]
    .trim()
    .split(/\s+/u)
    .filter((word) => !/^(dr|mr|mrs|ms|mx)\.?$/iu.test(word));
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words.at(-1)?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}
