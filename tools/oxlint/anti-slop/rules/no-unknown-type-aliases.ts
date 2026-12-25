import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { followAlias, moduleTypeAliases } from "../shared/type-aliases.ts";
import type { TypeAliases } from "../shared/type-aliases.ts";

function resolvesToUnknown(
  type: ESTree.TSType,
  aliases: TypeAliases,
  hidden: ReadonlySet<string>,
): boolean {
  if (type.type === "TSUnknownKeyword") return true;
  if (type.type === "TSParenthesizedType") {
    return resolvesToUnknown(type.typeAnnotation, aliases, hidden);
  }
  const alias = followAlias(type, aliases, hidden);
  return alias !== null && resolvesToUnknown(alias.type, aliases, alias.hidden);
}

/** Ban named aliases that merely conceal TypeScript's unknown top type. */
export const noUnknownTypeAliasesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow type aliases whose resolved type is unknown; unknown must remain visible at an allowed boundary.",
    },
    messages: {
      unknownAlias:
        "Type alias `{{alias}}` hides `unknown`. Keep `unknown` explicit at the parsing boundary or on an allowed `cause` field; otherwise use the parsed owner type.",
    },
  },
  createOnce(context) {
    return {
      Program(node) {
        const aliases = moduleTypeAliases(node);
        for (const alias of aliases.values()) {
          if (!resolvesToUnknown(alias.typeAnnotation, aliases, new Set([alias.id.name]))) continue;
          context.report({
            node: alias.id,
            messageId: "unknownAlias",
            data: { alias: alias.id.name },
          });
        }
      },
    };
  },
});
