import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { transformSync } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { forgetBrowser } from "../../support/browser";

class RedirectSignal extends Error {
  readonly target: string;
  constructor(target: string) {
    super(`redirect:${target}`);
    this.target = target;
  }
}

Object.assign(globalThis, {
  testCreateElement: createElement,
  testUiRedirect(target: string): never {
    throw new RedirectSignal(target);
  },
});

const SRC_ROOT = new URL("../../../src/", import.meta.url).href;

registerHooks({
  resolve: (specifier, context, nextResolve) => {
    if (specifier === "next/navigation") {
      return {
        url: `data:text/javascript,${encodeURIComponent(
          "export const redirect = (target) => globalThis.testUiRedirect(target); export const useRouter = () => ({ push() {}, replace() {}, refresh() {} });",
        )}`,
        shortCircuit: true,
      };
    }
    if (specifier === "next/link") {
      return {
        url: `data:text/javascript,${encodeURIComponent(
          'export default function Link({ href, children, ...rest }) { return globalThis.testCreateElement("a", { href, ...rest }, children); }',
        )}`,
        shortCircuit: true,
      };
    }
    if (specifier === "next/image") {
      return {
        url: `data:text/javascript,${encodeURIComponent(
          'export default function Image({ unoptimized: _u, ...rest }) { return globalThis.testCreateElement("img", rest); }',
        )}`,
        shortCircuit: true,
      };
    }
    if (specifier === "next/server") {
      return {
        url: `data:text/javascript,${encodeURIComponent("export const after = () => {};")}`,
        shortCircuit: true,
      };
    }
    if (specifier.endsWith(".css")) {
      return { url: "data:text/javascript,export%20{}", shortCircuit: true };
    }
    const target = specifier.startsWith("@/") ? SRC_ROOT + specifier.slice(2) : specifier;
    const isRelative =
      target.startsWith("./") || target.startsWith("../") || target.startsWith("file:");
    if (isRelative && !/\.(?:[cm]?[jt]sx?|json)$/u.test(target)) {
      for (const suffix of [".tsx", "/index.tsx", ".ts", "/index.ts"]) {
        try {
          return nextResolve(target + suffix, context);
        } catch {
          // Try next extension.
        }
      }
    }
    return nextResolve(target, context);
  },
  load: (url, context, nextLoad) => {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const source = readFileSync(fileURLToPath(url), "utf8");
      const { code } = transformSync(source, {
        loader: "tsx",
        jsx: "automatic",
        format: "esm",
        target: "node22",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { AuthAlert, AuthCard, AuthSubmit } = await import("@/portal/screens/sign-in/auth-card");
const { default: AdminLoginPage } = await import("@/app/admin/login/page");
const { default: VerifyFactorPage } = await import("@/app/admin/login/verify/page");
const { default: ForgotPasswordPage } = await import("@/app/admin/forgot-password/page");
const { default: SetPasswordPage } = await import("@/app/admin/set-password/page");
const { default: ConfirmAuthPage } = await import("@/app/admin/auth/confirm/page");
const { keepProgress } = await import("@/platform/session/progress");
const { startMedplum } = await import("../../support/medplum");

const expectRedirect = async (run: () => Promise<unknown>, target: string) => {
  await assert.rejects(
    run,
    (error: unknown) => error instanceof RedirectSignal && error.target === target,
  );
};

void describe("sign-in shared primitives and server pages", () => {
  beforeEach(async () => {
    forgetBrowser();
    await startMedplum();
  });

  void it("renders AuthCard footers cleanly, AuthAlert role=alert, and AuthSubmit cursor states", () => {
    const body = createElement("p", null, "Body");
    const withFooter = renderToStaticMarkup(
      AuthCard({
        title: "Title",
        description: "Desc",
        footer: "Footer note",
        children: body,
      }),
    );
    assert.match(withFooter, /Footer note/u);
    assert.match(withFooter, /Title/u);

    for (const empty of [undefined, null, false, ""]) {
      const html = renderToStaticMarkup(
        AuthCard({
          title: "No footer",
          description: "Desc",
          footer: empty,
          children: body,
        }),
      );
      assert.doesNotMatch(html, /mt-5 text-center/u);
    }

    const alert = renderToStaticMarkup(
      AuthAlert({ className: "mt-5", children: "Session expired" }),
    );
    assert.match(alert, /role="alert"/u);
    assert.match(alert, /mt-5/u);

    const pendingBtn = renderToStaticMarkup(
      createElement(AuthSubmit, { pending: true, label: "Go", pendingLabel: "Going…" }),
    );
    assert.match(pendingBtn, /disabled:cursor-wait/u);
    assert.match(pendingBtn, /Going…/u);

    const cooldownBtn = renderToStaticMarkup(
      createElement(AuthSubmit, {
        pending: false,
        disabled: true,
        label: "Resend in 60s",
        pendingLabel: "Sending…",
      }),
    );
    assert.match(cooldownBtn, /disabled:cursor-not-allowed/u);
    assert.doesNotMatch(cooldownBtn, /disabled:cursor-wait/u);
  });

  void it("renders all five sign-in pages and enforces server redirects when progress is absent", async () => {
    const loginEnded = renderToStaticMarkup(
      await AdminLoginPage({ searchParams: Promise.resolve({ auth: "ended" }) }),
    );
    assert.match(loginEnded, /Your sign-in has ended/u);
    const loginUnknown = renderToStaticMarkup(
      await AdminLoginPage({ searchParams: Promise.resolve({ auth: "unknown" }) }),
    );
    assert.doesNotMatch(loginUnknown, /role="alert"/u);

    const forgotHtml = renderToStaticMarkup(await ForgotPasswordPage());
    assert.match(forgotHtml, /Reset your password/u);

    const confirmHtml = renderToStaticMarkup(createElement(ConfirmAuthPage));
    assert.match(confirmHtml, /Secure password setup/u);
    assert.match(confirmHtml, /\/admin\/forgot-password/u);

    // Verify and set-password redirect when progress is absent.
    await expectRedirect(async () => VerifyFactorPage(), "/admin/login");
    await expectRedirect(async () => SetPasswordPage(), "/admin/login?auth=invalid");

    // Factor page renders code entry vs authenticator enrollment based on progress.setup.
    await keepProgress({
      kind: "factor",
      login: "login-1",
      verifier: "v-1",
      setup: null,
    });
    assert.match(renderToStaticMarkup(await VerifyFactorPage()), /Enter your code/u);

    await keepProgress({
      kind: "factor",
      login: "login-2",
      verifier: "v-2",
      setup: {
        uri: "otpauth://totp/WestchaseGI:robin@mock.com?secret=JBSWY3DPEHPK3PXP",
        image: "data:image/png;base64,AAAA",
      },
    });
    const enrollHtml = renderToStaticMarkup(await VerifyFactorPage());
    assert.match(enrollHtml, /Set up your authenticator/u);
    assert.match(enrollHtml, /JBSWY3DPEHPK3PXP/u);

    // Set-password page switches copy between invite and recovery flows.
    await keepProgress({
      kind: "password",
      flow: "invite",
      memberId: "m-1",
      grant: { id: "g-1", secret: "s-1" },
    });
    assert.match(renderToStaticMarkup(await SetPasswordPage()), /Create your password/u);

    await keepProgress({
      kind: "password",
      flow: "recovery",
      memberId: "m-1",
      grant: { id: "g-1", secret: "s-1" },
    });
    assert.match(renderToStaticMarkup(await SetPasswordPage()), /Choose a new password/u);
  });
});
