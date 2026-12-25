import type { ESTree } from "@oxlint/plugins";

export type TypeAliases = ReadonlyMap<string, ESTree.TSTypeAliasDeclaration>;

/** The type aliases a file declares at its top level, by name. */
export function moduleTypeAliases(program: ESTree.Program): TypeAliases {
  const aliases = new Map<string, ESTree.TSTypeAliasDeclaration>();
  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type === "TSTypeAliasDeclaration") {
      aliases.set(declaration.id.name, declaration);
    }
  }
  return aliases;
}

/**
 * Follows a reference to one of `aliases` a single step. `hidden` holds the names that do not mean
 * the alias here: those a type parameter shadows and those already followed. A generic alias is
 * never followed.
 */
export function followAlias(
  type: ESTree.TSType,
  aliases: TypeAliases,
  hidden: ReadonlySet<string>,
) {
  if (type.type !== "TSTypeReference" || type.typeName.type !== "Identifier") return null;
  const { name } = type.typeName;
  if ((type.typeArguments?.params.length ?? 0) > 0 || hidden.has(name)) return null;
  const alias = aliases.get(name);
  if (alias === undefined || (alias.typeParameters ?? null) !== null) return null;
  return { type: alias.typeAnnotation, hidden: new Set([...hidden, name]) };
}
