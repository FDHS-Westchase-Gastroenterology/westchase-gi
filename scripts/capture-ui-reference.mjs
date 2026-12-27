import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

const DEFAULT_ORIGIN = "https://westchasegi.com";
const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const outputDirectory = resolve(scriptDirectory, "../ui-reference");

function originFrom(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error(`Expected an http(s) origin, received: ${input}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Expected an http(s) origin, received: ${input}`);
  }
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url;
}

const origin = originFrom(process.argv[2] ?? DEFAULT_ORIGIN);

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

const publicCapture = (device, name, path, extra = {}) => ({
  name: `${device}-${name}`,
  path,
  viewport: VIEWPORTS[device],
  ready: "main h1",
  ...extra,
});

const APPOINTMENT_PANEL = '[data-testid="appointment-request-panel"]';

const publicCaptures = [
  publicCapture("desktop", "en-home", "/en", { locale: "en" }),
  // The English-evidence first visit is banner + hero alone: the chooser only
  // Interrupts on a locale mismatch (I4).
  publicCapture("desktop", "en-home-first-visit", "/en", { firstVisit: true }),
  // The one standing interruption: the chooser when the browser's language
  // Mismatches the served locale, with that language suggested.
  publicCapture("desktop", "en-home-locale-hint", "/en", {
    firstVisit: true,
    browserLocale: "es",
    ready: ".language-dialog[data-open]",
  }),
  publicCapture("desktop", "en-services", "/en/services", { locale: "en" }),
  publicCapture("desktop", "en-physicians", "/en/physicians", { locale: "en" }),
  publicCapture("desktop", "en-appointment", "/en/appointment", {
    locale: "en",
    ready: APPOINTMENT_PANEL,
  }),
  publicCapture("desktop", "en-contact", "/en/contact", { locale: "en", ready: APPOINTMENT_PANEL }),
  publicCapture("desktop", "ar-home", "/ar", { locale: "ar" }),
  publicCapture("desktop", "review", "/review"),
  publicCapture("mobile", "en-home", "/en", { locale: "en" }),
  publicCapture("mobile", "en-menu", "/en", {
    locale: "en",
    afterReady: async (page) => {
      await page.getByRole("button", { name: "Menu", exact: true }).click();
      await page.getByRole("button", { name: "Close", exact: true }).waitFor();
      /* With reduced motion the drawer fades in. */
      await page.waitForFunction(() => {
        const menu = document.querySelector('[data-slot="drawer-content"]');
        return menu !== null && getComputedStyle(menu).opacity === "1";
      });
    },
  }),
  publicCapture("mobile", "en-procedure-prep", "/en/procedure-prep", { locale: "en" }),
  publicCapture("mobile", "ar-home", "/ar", { locale: "ar" }),
];

async function settle(page) {
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}

async function saveScreenshot(page, name) {
  await page.screenshot({
    path: resolve(outputDirectory, `${name}.png`),
    style: "nextjs-portal { display: none !important; }",
  });
  console.log(`Captured ${name}.png`);
}

await mkdir(outputDirectory, { recursive: true });
console.log(`Capturing UI reference from ${origin.origin}`);
const chromiumExecutablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
const browser = await chromium.launch(
  chromiumExecutablePath ? { executablePath: chromiumExecutablePath } : undefined,
);

try {
  for (const capture of publicCaptures) {
    const contextOptions = {
      viewport: capture.viewport,
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
    };
    if (capture.browserLocale) {
      contextOptions.locale = capture.browserLocale;
    }
    const context = await browser.newContext(contextOptions);
    try {
      if (!capture.firstVisit && capture.locale) {
        await context.addCookies([
          { name: "wgi-locale", value: capture.locale, url: origin.origin },
        ]);
      }

      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      await page.goto(new URL(capture.path, origin).toString(), {
        waitUntil: "domcontentloaded",
      });
      if (new URL(page.url()).origin !== origin.origin) {
        throw new Error(`Unexpected redirect for ${capture.path}: ${page.url()}`);
      }
      await page.locator(capture.ready).waitFor({ state: "visible" });
      await settle(page);
      await capture.afterReady?.(page);
      await settle(page);
      await saveScreenshot(page, capture.name);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
