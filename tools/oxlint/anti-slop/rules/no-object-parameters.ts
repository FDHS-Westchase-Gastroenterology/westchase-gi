import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode } from "@oxlint/plugins";

import { lexicalTypeParameterNames } from "../shared/lexical-type-parameters.ts";
import { onSignatures, parameterAnnotation } from "../shared/signatures.ts";
import type { Signature } from "../shared/signatures.ts";
import { followAlias, moduleTypeAliases } from "../shared/type-aliases.ts";
import type { TypeAliases } from "../shared/type-aliases.ts";

function parameterName(parameter: ESTree.ParamPattern, sourceCode: SourceCode): string {
  return parameter.type === "Identifier"
    ? parameter.name
    : sourceCode.getText(parameter).replace(/\s*:\s*object\s*$/u, "");
}

/** Ban the broad object type on function inputs, including local aliases to object. */
export const noObjectParametersRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow object function parameters; inputs must use an owner-provided type and be parsed at their boundary.",
    },
    messages: {
      objectParameter:
        "Parameter `{{parameter}}` uses the broad `object` type. Accept a named owner type; parse external input at its boundary before calling this function.",
    },
  },
  createOnce(context) {
    let aliases: TypeAliases = new Map();

    const resolvesToObject = (type: ESTree.TSType, hidden: ReadonlySet<string>): boolean => {
      if (type.type === "TSObjectKeyword") return true;
      if (type.type === "TSParenthesizedType") return resolvesToObject(type.typeAnnotation, hidden);
      if (type.type === "TSUnionType") {
        return type.types.some((member) => resolvesToObject(member, hidden));
      }
      const alias = followAlias(type, aliases, hidden);
      return alias !== null && resolvesToObject(alias.type, alias.hidden);
    };

    const checkParameters = (node: Signature) => {
      const shadowedAliases = lexicalTypeParameterNames(node, context.sourceCode.visitorKeys);
      for (const parameter of node.params) {
        const annotation = parameterAnnotation(parameter);
        if (annotation === null || annotation === undefined) continue;
        if (!resolvesToObject(annotation.typeAnnotation, shadowedAliases)) continue;
        context.report({
          node: annotation.typeAnnotation,
          messageId: "objectParameter",
          data: { parameter: parameterName(parameter, context.sourceCode) },
        });
      }
    };

    return {
      Program(node) {
        aliases = moduleTypeAliases(node);
      },
      ...onSignatures(checkParameters),
    };
  },
});
