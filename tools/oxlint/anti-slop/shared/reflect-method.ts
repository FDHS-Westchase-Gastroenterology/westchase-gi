import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, SourceCode, Variable } from "@oxlint/plugins";

function resolveVariable(
  sourceCode: SourceCode,
  identifier: ESTree.IdentifierReference,
): Variable | null {
  let scope: Scope | null = sourceCode.getScope(identifier);
  while (scope !== null) {
    const variable = scope.set.get(identifier.name);
    if (variable !== undefined) return variable;
    scope = scope.upper;
  }
  return null;
}

function isGlobalReflect(sourceCode: SourceCode, expression: ESTree.Expression): boolean {
  if (expression.type !== "Identifier" || expression.name !== "Reflect") return false;
  if (sourceCode.isGlobalReference(expression)) return true;
  const variable = resolveVariable(sourceCode, expression);
  return variable === null || variable.defs.length === 0;
}

/** Reports whether a call target names one method on the global Reflect object. */
function isGlobalReflectMethodCall(
  sourceCode: SourceCode,
  callee: ESTree.Expression,
  methodName: string,
): boolean {
  if (!("property" in callee) || !("object" in callee) || !("computed" in callee)) return false;
  if (!isGlobalReflect(sourceCode, callee.object)) return false;
  const property = callee.property;
  return callee.computed
    ? property.type === "Literal" && property.value === methodName
    : property.type === "Identifier" && property.name === methodName;
}

/** A rule that bans one method of the global Reflect object. */
export function banReflectMethod(
  method: "apply" | "get",
  { description, message }: Readonly<{ description: string; message: string }>,
) {
  return defineRule({
    meta: { type: "problem", docs: { description }, messages: { banned: message } },
    createOnce(context) {
      return {
        CallExpression(node) {
          if (node.callee.type === "Super" || node.callee.type === "V8IntrinsicExpression") return;
          if (isGlobalReflectMethodCall(context.sourceCode, node.callee, method)) {
            context.report({ node, messageId: "banned" });
          }
        },
      };
    },
  });
}
