import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { portalPolicy } from "@/platform/http/portal-policy";

import nextConfig from "../../../next.config";

/* What the portal's pages may load, run and reach. That a page really carries its nonce is checked
   with the proxy, in session/access.test.ts. */

const directives = (policy: string) =>
  new Map(
    policy.split("; ").map((directive): [string, string[]] => {
      const [name = "", ...sources] = directive.split(" ");
      return [name, sources];
    }),
  );

void describe("the portal's content policy", () => {
  void it("reaches no other server, with or without a nonce", () => {
    for (const nonce of [null, "bm9uY2U="]) {
      const sources = [...directives(portalPolicy(nonce)).values()].flat();
      const allowed = /^'(?:self|none|strict-dynamic|unsafe-inline|nonce-[\w=]+)'$|^data:$/u;
      assert.deepEqual(
        sources.filter((source) => !allowed.test(source)),
        [],
      );
    }
  });

  void it("runs an inline script only with the page's nonce, and never one from an attribute", () => {
    const withNonce = directives(portalPolicy("bm9uY2U="));
    assert.deepEqual(withNonce.get("script-src"), ["'nonce-bm9uY2U='", "'strict-dynamic'"]);
    assert.deepEqual(directives(portalPolicy(null)).get("script-src"), ["'self'"]);
    assert.deepEqual(withNonce.get("script-src-attr"), ["'none'"]);
  });

  void it("takes inline styles only as attributes, and pictures from data: only", () => {
    const policy = directives(portalPolicy(null));
    const naming = (source: string) =>
      [...policy].filter(([, sources]) => sources.includes(source)).map(([name]) => name);
    assert.deepEqual(naming("'unsafe-inline'"), ["style-src-attr"]);
    assert.deepEqual(naming("data:"), ["img-src"]);
  });

  void it("covers every answer under /admin that the proxy does not see", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const policyOf = (source: string) =>
      rules
        .find((rule) => rule.source === source)
        ?.headers.find(({ key }) => key === "Content-Security-Policy")?.value;
    assert.equal(policyOf("/admin/:path*"), portalPolicy(null));
    assert.equal(policyOf("/:path*"), "frame-ancestors 'none'");
    // Next.js applies the last rule that matches.
    assert.equal(rules.at(-1)?.source, "/admin/:path*");
  });
});
