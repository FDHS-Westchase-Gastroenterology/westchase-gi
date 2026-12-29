import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

const DEFAULT_ORIGIN = "https://westchasegi.com";
const DEFAULT_PORTAL_ORIGIN = "http://localhost:3000";
const LOOPBACK = new Set(["localhost", "127.0.0.1"]);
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

const args = process.argv.slice(2);
const portalMode = args.includes("--portal");
const origin = originFrom(
  args.find((argument) => argument !== "--portal") ??
    (portalMode ? DEFAULT_PORTAL_ORIGIN : DEFAULT_ORIGIN),
);

/** The portal is captured only where `npm run dev` serves it, with its fictional practice. */
async function portalSession() {
  if (!LOOPBACK.has(origin.hostname)) {
    throw new Error(`Portal references require a local origin, received: ${origin.origin}`);
  }
  // Loaded here because it needs the module loader that only the portal script starts with.
  const { openLocalSession } = await import("./dev/session.ts");
  return openLocalSession(Number(origin.port));
}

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
    ready: "main form",
  }),
  publicCapture("desktop", "en-contact", "/en/contact", { locale: "en", ready: "main form" }),
  publicCapture("desktop", "ar-home", "/ar", { locale: "ar" }),
  publicCapture("desktop", "review", "/review"),
  publicCapture("desktop", "admin-login", "/admin/login", { ready: "form" }),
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

/* The states below open and read; none of them saves. An answer or a day picked on the card is a
   draft in the page, gone when the next capture navigates away. */
const OPEN_BOOKING_DAY = ".wgi-booking-month [data-open-times]";
const LOADED_RECORD =
  "#wgi-full-record .wgi-sheet-body:not(:has(.wgi-sheet-skeleton, .wgi-sheet-state))";

async function openRequestCard(page) {
  await page.locator(".wgi-list-row .appt-line-trigger").first().click();
  await page.locator(".wgi-record-card .wgi-record-foot").waitFor({ state: "visible" });
  /* The card reads the request's own words as it opens. The picture waits for them, so it shows
     them and they are there to redact: while it reads, and when it cannot, the panel has a role. */
  await page
    .locator(".wgi-record-card .wgi-record-context:not([role])")
    .waitFor({ state: "visible" });
}

async function openBookingMonth(page) {
  await openRequestCard(page);
  await page
    .locator(".wgi-record-card")
    .getByRole("radio", { name: "Appointment scheduled", exact: true })
    .click();
  await page.locator(OPEN_BOOKING_DAY).first().waitFor({ state: "visible" });
}

const DAY_MS = 86_400_000;
const WEEKS_EITHER_SIDE = 13;

function dayViewUrl(offset) {
  const date = new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);
  return new URL(`/admin/schedule?view=day&date=${date}`, origin).toString();
}

/** The day nearest today with a visit, a week either way at a time. */
async function nearestDayWithVisit(page) {
  for (let week = 0; week < WEEKS_EITHER_SIDE; week += 1) {
    const offsets = Array.from({ length: 7 }, (_, day) => week * 7 + day).flatMap((offset) =>
      offset === 0 ? [0] : [offset, -offset],
    );
    const days = await Promise.all(
      offsets.map(async (offset) => {
        const response = await page.request.get(dayViewUrl(offset));
        if (!response.ok()) throw new Error(`The Day view answered ${response.status()}`);
        return { url: dayViewUrl(offset), html: await response.text() };
      }),
    );
    const found = days.find(({ html }) => html.includes('class="wgi-dayview-block-open"'));
    if (found) return found.url;
  }
  throw new Error("No appointment within three months; start `npm run dev` with the full profile");
}

async function openAppointmentCard(page) {
  await page.goto(await nearestDayWithVisit(page), { waitUntil: "domcontentloaded" });
  /* Clicked while the page is still streaming in, the visit scrolls the day by an hour. */
  await page.locator(".wgi-dayview-block-open").first().waitFor({ state: "visible" });
  await page.waitForTimeout(250);
  await page.locator(".wgi-dayview-block-open").first().click();
  await page.locator(".wgi-week-card .wgi-week-card-record").waitFor({ state: "visible" });
}

/* The portal screens captured as they open, each at both widths unless marked desktop only. */
const PORTAL_SCREENS = [
  { screen: "home", path: "/admin", ready: "main h1" },
  { screen: "schedule", path: "/admin/schedule", ready: '[role="grid"]' },
  {
    screen: "schedule-week",
    path: "/admin/schedule?view=week",
    ready: ".wgi-week-grid",
    desktopOnly: true,
  },
  {
    screen: "schedule-day",
    path: "/admin/schedule?view=day",
    ready: ".wgi-dayview-grid",
    desktopOnly: true,
  },
  { screen: "review-flyers", path: "/admin/review-flyers", ready: "main h1" },
  { screen: "settings-providers", path: "/admin/settings/providers", ready: "main h1" },
  {
    screen: "settings-appointment-types",
    path: "/admin/settings/appointment-types",
    ready: "main h1",
  },
  { screen: "settings-locations", path: "/admin/settings/locations", ready: "main h1" },
  { screen: "settings-staff", path: "/admin/settings/staff", ready: "main h1" },
  {
    screen: "settings-notifications",
    path: "/admin/settings/notifications",
    ready: '[data-testid="recipients-manager"]',
  },
  {
    screen: "settings-software",
    path: "/admin/settings/software",
    ready: '[data-testid="managed-product"]',
  },
  { screen: "audit", path: "/admin/audit", ready: "main h1" },
  { screen: "help", path: "/admin/help", ready: "main h1" },
];

const screenCapture = (device, { screen, path, ready }) => ({
  name: `${device}-portal-${screen}`,
  path,
  viewport: VIEWPORTS[device],
  ready,
});

const desktopPortal = (screen, path, ready, afterReady) => ({
  name: `desktop-portal-${screen}`,
  path,
  viewport: VIEWPORTS.desktop,
  ready,
  afterReady,
});

const portalCaptures = [
  ...PORTAL_SCREENS.map((entry) => screenCapture("desktop", entry)),
  desktopPortal("find-patient", "/admin", "main h1", async (page) => {
    await page.keyboard.press("/");
    await page.locator(".wgi-finder input").waitFor({ state: "visible" });
  }),
  desktopPortal("request-card", "/admin", '[data-testid="home-line-list"]', openRequestCard),
  desktopPortal("full-record", "/admin", '[data-testid="home-line-list"]', async (page) => {
    await openRequestCard(page);
    await page.getByRole("button", { name: "Open full record", exact: true }).click();
    await page.locator(LOADED_RECORD).waitFor({ state: "visible" });
  }),
  desktopPortal("booking-month", "/admin", '[data-testid="home-line-list"]', openBookingMonth),
  desktopPortal("day-popover", "/admin", '[data-testid="home-line-list"]', async (page) => {
    await openBookingMonth(page);
    await page.locator(OPEN_BOOKING_DAY).first().hover();
    await page.locator(".wgi-day-popover").waitFor({ state: "visible" });
  }),
  desktopPortal(
    "add-request",
    "/admin",
    '[data-testid="home-add-patient-request"]',
    async (page) => {
      await page.getByTestId("home-add-patient-request").click();
      await page.locator('[data-testid="add-appointment-dialog"] form').waitFor();
    },
  ),
  desktopPortal("print-sheet", "/admin", '[data-testid="home-print-requests"]', async (page) => {
    await page.getByTestId("home-print-requests").click();
    await page.locator('.wgi-print-paper[data-state="record"]').waitFor({ state: "visible" });
  }),
  desktopPortal(
    "appointment-card",
    "/admin/schedule?view=day",
    ".wgi-hours-pill",
    openAppointmentCard,
  ),
  desktopPortal("day-hours", "/admin/schedule?view=day", ".wgi-hours-pill", async (page) => {
    await page.locator(".wgi-hours-pill").click();
    await page.locator(".wgi-hours-sheet .wgi-hours-row").first().waitFor();
  }),
  ...PORTAL_SCREENS.filter((entry) => !entry.desktopOnly).map((entry) =>
    screenCapture("mobile", entry),
  ),
];

/** The first match a person sees: a page that is still arriving can hold a second, hidden one. */
const shown = (page, selector) => page.locator(selector).filter({ visible: true }).first();

async function settle(page) {
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}

async function assertNoHorizontalOverflow(page, label) {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
  }));
  if (dimensions.scrollWidth > dimensions.clientWidth + 1) {
    throw new Error(
      `${label} overflows horizontally: ${dimensions.scrollWidth}px content in a ${dimensions.clientWidth}px viewport`,
    );
  }
}

async function redactPortalData(page) {
  // The portal's policy blocks an added style element, but not a style sheet a script makes.
  await page.evaluate(
    (rules) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(rules);
      document.adoptedStyleSheets.push(sheet);
    },
    `
      /* A list laid out with display: contents draws no box to filter, so its rows blur too. */
      [data-testid="recipient-list"],
      [data-testid="recipient-list"] > *,
      [data-testid="notification-preview"] [data-ui-redact],
      [data-testid="staff-list"],
      [data-testid="staff-list"] > *,
      [data-testid="audit-table"] tbody,
      [data-testid="release-engagement-table"] tbody,
      [data-testid="release-engagement-cards"],
      [data-testid="activity-feed"],
      [data-testid="maintainer-list"],
      .printed-page-identity h2,
      .printed-page-grid dd,
      .printed-page-message,
      .printed-page-notes,
      .printed-page-history,
      .printed-page-footer span {
        filter: blur(8px);
        user-select: none;
      }
    `,
  );
  await page.evaluate(() => {
    const syntheticPatientText = {
      "patient-name": "Sample Patient",
      "patient-contact": "(813) 555-0100",
      "patient-message": "Fictional appointment request details.",
      "staff-note": "Fictional staff note.",
    };
    document.querySelectorAll("[data-ui-redact]").forEach((element) => {
      const kind = element.getAttribute("data-ui-redact");
      if (!kind || !(kind in syntheticPatientText)) return;
      element.textContent = syntheticPatientText[kind];
      element.removeAttribute("title");
      if (element instanceof HTMLAnchorElement) element.removeAttribute("href");
    });
    const sessionUser = document.querySelector('[data-testid="session-user"]');
    if (sessionUser) sessionUser.textContent = "Staff Member";
    const sessionEmail = document.querySelector('[data-testid="session-email"]');
    if (sessionEmail) {
      sessionEmail.textContent = "staff@example.com";
      sessionEmail.removeAttribute("title");
    }
    const greeting = document.querySelector('[data-testid="home-greeting"]');
    if (greeting) greeting.textContent = "Good morning, Staff.";
    const queueHeadline = document.querySelector('[data-testid="queue-overview-headline"]');
    if (queueHeadline) {
      const count = document.createElement("strong");
      count.className = "font-black text-[var(--portal-attention-ink)]";
      count.textContent = "3";
      queueHeadline.replaceChildren(count, " new appointment requests are waiting.");
    }
    const emptyPrint = document.querySelector('[data-testid="print-new-empty"]');
    if (emptyPrint instanceof HTMLElement) {
      emptyPrint.textContent = "Print all 3";
      const control = emptyPrint.closest("button");
      if (control) {
        control.disabled = false;
        control.classList.remove("btn-outline");
        control.classList.add("btn-navy");
      }
    }
    const removeSelectors = [
      '[data-testid="queue-overview-unavailable"] > :not([data-testid="queue-overview-headline"])',
      '[data-testid="queue-overview-oldest"]',
      ".portal-attention-next",
      '[data-testid="no-recipients-warning"]',
      '[data-testid="delivery-failure-warning"]',
      "[data-tour-tip]",
      ".wgi-tour-ring",
      '[data-testid="portal-release-announcement"]',
      '[data-testid="portal-release-utility"]',
      "nextjs-portal",
    ];
    document.querySelectorAll(removeSelectors.join(", ")).forEach((element) => element.remove());
  });
}

async function saveScreenshot(page, name) {
  await page.screenshot({
    path: resolve(outputDirectory, `${name}.png`),
    style: "nextjs-portal { display: none !important; }",
  });
  console.log(`Captured ${name}.png`);
}

async function capturePortalReferences(browser, session) {
  const context = await browser.newContext({
    viewport: portalCaptures[0].viewport,
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  try {
    await context.addCookies([
      { name: "wgi-portal-session", value: session, url: origin.origin, httpOnly: true },
    ]);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const blocked = [];
    page.on("console", (message) => {
      if (message.text().includes("Content Security Policy")) blocked.push(message.text());
    });
    for (const capture of portalCaptures) {
      await page.setViewportSize(capture.viewport);
      await page.goto(new URL(capture.path, origin).toString(), {
        waitUntil: "domcontentloaded",
      });
      await shown(page, capture.ready).waitFor();
      await page.waitForTimeout(250);
      if (capture.afterReady) {
        await capture.afterReady(page);
        await page.waitForTimeout(250);
        await page.waitForFunction(() =>
          document
            .getAnimations()
            .every(
              (animation) =>
                animation.playState !== "running" ||
                animation.effect?.getComputedTiming().endTime === Infinity,
            ),
        );
      }
      if (capture.path === "/admin/review-flyers") {
        await page.waitForFunction(() => {
          const images = Array.from(document.querySelectorAll("[data-review-target] img"));
          const visibleImages = images.filter((image) => {
            const bounds = image.getBoundingClientRect();
            return bounds.bottom > 0 && bounds.top < window.innerHeight;
          });
          return (
            visibleImages.length > 0 &&
            visibleImages.every((image) => image.complete && image.naturalWidth > 0)
          );
        });
      }
      if (blocked.length > 0) {
        throw new Error(`${capture.name} asks for what the portal's policy blocks: ${blocked[0]}`);
      }
      await redactPortalData(page);
      await settle(page);
      await assertNoHorizontalOverflow(page, capture.name);
      await saveScreenshot(page, capture.name);
      // Playwright's own style element, which hides the text cursor in the picture, is blocked too.
      blocked.length = 0;
      if (capture.name.startsWith("mobile-")) {
        await page.setViewportSize({ width: 320, height: capture.viewport.height });
        await settle(page);
        await assertNoHorizontalOverflow(page, `${capture.name} at 320px`);
      }
    }
  } finally {
    await context.close();
  }
}

await mkdir(outputDirectory, { recursive: true });
console.log(`Capturing UI reference from ${origin.origin}`);
const chromiumExecutablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
const browser = await chromium.launch(
  chromiumExecutablePath ? { executablePath: chromiumExecutablePath } : undefined,
);

try {
  if (!portalMode) {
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
        await shown(page, capture.ready).waitFor();
        await settle(page);
        await capture.afterReady?.(page);
        await settle(page);
        await saveScreenshot(page, capture.name);
      } finally {
        await context.close();
      }
    }
  }
  if (portalMode) await capturePortalReferences(browser, await portalSession());
} finally {
  await browser.close();
}
