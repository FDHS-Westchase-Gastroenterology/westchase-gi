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

const args = process.argv.slice(2);
const portalMode = args.includes("--portal");
const origin = originFrom(args.find((argument) => argument !== "--portal") ?? DEFAULT_ORIGIN);

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name} for portal references`);
  return value;
}

function portalCredentials() {
  if (origin.hostname === "localhost" || origin.hostname === "127.0.0.1") {
    return {
      email: requiredEnv("PORTAL_SEED_ADMIN_EMAIL"),
      password: requiredEnv("PORTAL_SEED_ADMIN_PASSWORD"),
    };
  }
  if (origin.hostname.endsWith(".vercel.app") && origin.hostname.includes("-git-")) {
    return {
      email: requiredEnv("PORTAL_PREVIEW_USERNAME"),
      password: requiredEnv("PORTAL_PREVIEW_PASSWORD"),
    };
  }
  throw new Error(
    `Portal references require a local or Vercel Preview origin, received: ${origin.origin}`,
  );
}

const publicCaptures = [
  {
    name: "desktop-en-home",
    path: "/en",
    viewport: { width: 1440, height: 900 },
    locale: "en",
    ready: "main h1",
  },
  // The English-evidence first visit is banner + hero alone: the chooser only
  // Interrupts on a locale mismatch (I4).
  {
    name: "desktop-en-home-first-visit",
    path: "/en",
    viewport: { width: 1440, height: 900 },
    firstVisit: true,
    ready: "main h1",
  },
  // The one standing interruption: the chooser when the browser's language
  // Mismatches the served locale, with that language suggested.
  {
    name: "desktop-en-home-locale-hint",
    path: "/en",
    viewport: { width: 1440, height: 900 },
    firstVisit: true,
    browserLocale: "es",
    ready: "dialog.language-dialog[open]",
  },
  {
    name: "desktop-en-services",
    path: "/en/services",
    viewport: { width: 1440, height: 900 },
    locale: "en",
    ready: "main h1",
  },
  {
    name: "desktop-en-physicians",
    path: "/en/physicians",
    viewport: { width: 1440, height: 900 },
    locale: "en",
    ready: "main h1",
  },
  {
    name: "desktop-en-appointment",
    path: "/en/appointment",
    viewport: { width: 1440, height: 900 },
    locale: "en",
    ready: "main form",
  },
  {
    name: "desktop-en-contact",
    path: "/en/contact",
    viewport: { width: 1440, height: 900 },
    locale: "en",
    ready: "main form",
  },
  {
    name: "desktop-ar-home",
    path: "/ar",
    viewport: { width: 1440, height: 900 },
    locale: "ar",
    ready: "main h1",
  },
  {
    name: "desktop-review",
    path: "/review",
    viewport: { width: 1440, height: 900 },
    ready: "main h1",
  },
  {
    name: "desktop-admin-login",
    path: "/admin/login",
    viewport: { width: 1440, height: 900 },
    ready: "form",
  },
  {
    name: "mobile-en-home",
    path: "/en",
    viewport: { width: 390, height: 844 },
    locale: "en",
    ready: "main h1",
  },
  {
    name: "mobile-en-menu",
    path: "/en",
    viewport: { width: 390, height: 844 },
    locale: "en",
    ready: "main h1",
    afterReady: async (page) => {
      await page.getByRole("button", { name: "Menu", exact: true }).click();
      await page.getByRole("button", { name: "Close", exact: true }).waitFor();
    },
  },
  {
    name: "mobile-en-procedure-prep",
    path: "/en/procedure-prep",
    viewport: { width: 390, height: 844 },
    locale: "en",
    ready: "main h1",
  },
  {
    name: "mobile-ar-home",
    path: "/ar",
    viewport: { width: 390, height: 844 },
    locale: "ar",
    ready: "main h1",
  },
];

/* The states below open and read; none of them saves. An answer or a day picked on the card is a
   draft in the page, gone when the next capture navigates away. */
const OPEN_BOOKING_DAY = ".wgi-booking-month [data-open-times]";
const LOADED_RECORD =
  "#wgi-full-record .wgi-sheet-body:not(:has(.wgi-sheet-skeleton, .wgi-sheet-state))";

async function openRequestCard(page) {
  await page.locator(".wgi-list-row .appt-line-trigger").first().click();
  await page.locator(".wgi-record-card .wgi-record-foot").waitFor({ state: "visible" });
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

/** The day nearest today with a visit, a week either way at a time. The demo data is seeded once,
    so its visits fall into the past as it ages. */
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
  throw new Error("No appointment within three months; reset the Preview demo data first");
}

async function openAppointmentCard(page) {
  await page.goto(await nearestDayWithVisit(page), { waitUntil: "domcontentloaded" });
  /* Clicked while the page is still streaming in, the visit scrolls the day by an hour. */
  await page.locator(".wgi-dayview-block-open").first().waitFor({ state: "visible" });
  await page.waitForTimeout(250);
  await page.locator(".wgi-dayview-block-open").first().click();
  await page.locator(".wgi-week-card .wgi-week-card-record").waitFor({ state: "visible" });
}

const portalCaptures = [
  {
    name: "desktop-portal-home",
    path: "/admin",
    viewport: { width: 1440, height: 900 },
    ready: "main h1",
  },
  {
    name: "desktop-portal-schedule",
    path: "/admin/schedule",
    viewport: { width: 1440, height: 900 },
    ready: '[role="grid"]',
  },
  {
    name: "desktop-portal-schedule-week",
    path: "/admin/schedule?view=week",
    viewport: { width: 1440, height: 900 },
    ready: ".wgi-week-grid",
  },
  {
    name: "desktop-portal-schedule-day",
    path: "/admin/schedule?view=day",
    viewport: { width: 1440, height: 900 },
    ready: ".wgi-dayview-grid",
  },
  {
    name: "desktop-portal-review-flyers",
    path: "/admin/review-flyers",
    viewport: { width: 1440, height: 900 },
    ready: "main h1",
  },
  {
    name: "desktop-portal-settings-providers",
    path: "/admin/settings/providers",
    viewport: { width: 1440, height: 900 },
    ready: "main h1",
  },
  {
    name: "desktop-portal-settings-appointment-types",
    path: "/admin/settings/appointment-types",
    viewport: { width: 1440, height: 900 },
    ready: "main h1",
  },
  {
    name: "desktop-portal-settings-locations",
    path: "/admin/settings/locations",
    viewport: { width: 1440, height: 900 },
    ready: "main h1",
  },
  {
    name: "desktop-portal-settings-staff",
    path: "/admin/settings/staff",
    viewport: { width: 1440, height: 900 },
    ready: "main h1",
  },
  {
    name: "desktop-portal-settings-notifications",
    path: "/admin/settings/notifications",
    viewport: { width: 1440, height: 900 },
    ready: '[data-testid="recipients-manager"]',
  },
  {
    name: "desktop-portal-settings-software",
    path: "/admin/settings/software",
    viewport: { width: 1440, height: 900 },
    ready: '[data-testid="managed-product"]',
  },
  {
    name: "desktop-portal-audit",
    path: "/admin/audit",
    viewport: { width: 1440, height: 900 },
    ready: "main h1",
  },
  {
    name: "desktop-portal-help",
    path: "/admin/help",
    viewport: { width: 1440, height: 900 },
    ready: "main h1",
  },
  {
    name: "desktop-portal-request-card",
    path: "/admin",
    viewport: { width: 1440, height: 900 },
    ready: '[data-testid="home-line-list"]',
    afterReady: openRequestCard,
  },
  {
    name: "desktop-portal-full-record",
    path: "/admin",
    viewport: { width: 1440, height: 900 },
    ready: '[data-testid="home-line-list"]',
    afterReady: async (page) => {
      await openRequestCard(page);
      await page.getByRole("button", { name: "Open full record", exact: true }).click();
      await page.locator(LOADED_RECORD).waitFor({ state: "visible" });
    },
  },
  {
    name: "desktop-portal-booking-month",
    path: "/admin",
    viewport: { width: 1440, height: 900 },
    ready: '[data-testid="home-line-list"]',
    afterReady: openBookingMonth,
  },
  {
    name: "desktop-portal-day-popover",
    path: "/admin",
    viewport: { width: 1440, height: 900 },
    ready: '[data-testid="home-line-list"]',
    afterReady: async (page) => {
      await openBookingMonth(page);
      await page.locator(OPEN_BOOKING_DAY).first().hover();
      await page.locator(".wgi-day-popover").waitFor({ state: "visible" });
    },
  },
  {
    name: "desktop-portal-add-request",
    path: "/admin",
    viewport: { width: 1440, height: 900 },
    ready: '[data-testid="home-add-patient-request"]',
    afterReady: async (page) => {
      await page.getByTestId("home-add-patient-request").click();
      await page.locator('[data-testid="add-appointment-dialog"] form').waitFor();
    },
  },
  {
    name: "desktop-portal-print-sheet",
    path: "/admin",
    viewport: { width: 1440, height: 900 },
    ready: '[data-testid="home-print-requests"]',
    afterReady: async (page) => {
      await page.getByTestId("home-print-requests").click();
      await page.locator('.wgi-print-paper[data-state="record"]').waitFor({ state: "visible" });
    },
  },
  {
    name: "desktop-portal-appointment-card",
    path: "/admin/schedule?view=day",
    viewport: { width: 1440, height: 900 },
    ready: ".wgi-hours-pill",
    afterReady: openAppointmentCard,
  },
  {
    name: "desktop-portal-day-hours",
    path: "/admin/schedule?view=day",
    viewport: { width: 1440, height: 900 },
    ready: ".wgi-hours-pill",
    afterReady: async (page) => {
      await page.locator(".wgi-hours-pill").click();
      await page.locator(".wgi-hours-sheet .wgi-hours-row").first().waitFor();
    },
  },
  {
    name: "mobile-portal-home",
    path: "/admin",
    viewport: { width: 390, height: 844 },
    ready: "main h1",
  },
  {
    name: "mobile-portal-schedule",
    path: "/admin/schedule",
    viewport: { width: 390, height: 844 },
    ready: '[role="grid"]',
  },
  {
    name: "mobile-portal-review-flyers",
    path: "/admin/review-flyers",
    viewport: { width: 390, height: 844 },
    ready: "main h1",
  },
  {
    name: "mobile-portal-settings-providers",
    path: "/admin/settings/providers",
    viewport: { width: 390, height: 844 },
    ready: "main h1",
  },
  {
    name: "mobile-portal-settings-appointment-types",
    path: "/admin/settings/appointment-types",
    viewport: { width: 390, height: 844 },
    ready: "main h1",
  },
  {
    name: "mobile-portal-settings-locations",
    path: "/admin/settings/locations",
    viewport: { width: 390, height: 844 },
    ready: "main h1",
  },
  {
    name: "mobile-portal-settings-staff",
    path: "/admin/settings/staff",
    viewport: { width: 390, height: 844 },
    ready: "main h1",
  },
  {
    name: "mobile-portal-settings-notifications",
    path: "/admin/settings/notifications",
    viewport: { width: 390, height: 844 },
    ready: '[data-testid="recipients-manager"]',
  },
  {
    name: "mobile-portal-settings-software",
    path: "/admin/settings/software",
    viewport: { width: 390, height: 844 },
    ready: '[data-testid="managed-product"]',
  },
  {
    name: "mobile-portal-audit",
    path: "/admin/audit",
    viewport: { width: 390, height: 844 },
    ready: "main h1",
  },
  {
    name: "mobile-portal-help",
    path: "/admin/help",
    viewport: { width: 390, height: 844 },
    ready: "main h1",
  },
];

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
  await page.addStyleTag({
    content: `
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
  });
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
    const greeting = document.querySelector('[data-testid="home-greeting"] .portal-sheet-greeting');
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
    document
      .querySelectorAll(
        '[data-testid="queue-overview-unavailable"] > :not([data-testid="queue-overview-headline"])',
      )
      .forEach((element) => element.remove());
    document.querySelector('[data-testid="queue-overview-oldest"]')?.remove();
    document.querySelector(".portal-attention-next")?.remove();
    document.querySelector('[data-testid="no-recipients-warning"]')?.remove();
    document.querySelector('[data-testid="delivery-failure-warning"]')?.remove();
    document
      .querySelectorAll("[data-tour-tip], .wgi-tour-ring")
      .forEach((element) => element.remove());
    document.querySelector('[data-testid="portal-release-announcement"]')?.remove();
    document.querySelector('[data-testid="portal-release-utility"]')?.remove();
    document.querySelector("nextjs-portal")?.remove();
  });
}

async function capturePortalReferences(browser, credentials) {
  const context = await browser.newContext({
    viewport: portalCaptures[0].viewport,
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    /* Pressed before React takes the form over, Sign in is a plain post the server refuses. */
    await page.goto(new URL("/admin/login", origin).toString(), { waitUntil: "networkidle" });
    await page.getByLabel("Email").fill(credentials.email);
    await page.getByLabel("Password").fill(credentials.password);
    await Promise.all([
      page.waitForURL((url) => url.origin === origin.origin && url.pathname === "/admin"),
      page.getByRole("button", { name: "Sign in", exact: true }).click(),
    ]);

    for (const capture of portalCaptures) {
      await page.setViewportSize(capture.viewport);
      await page.goto(new URL(capture.path, origin).toString(), {
        waitUntil: "domcontentloaded",
      });
      await page.locator(capture.ready).waitFor({ state: "visible" });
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
      await redactPortalData(page);
      await settle(page);
      await assertNoHorizontalOverflow(page, capture.name);
      await page.screenshot({
        path: resolve(outputDirectory, `${capture.name}.png`),
        style: "nextjs-portal { display: none !important; }",
      });
      if (capture.name.startsWith("mobile-")) {
        await page.setViewportSize({ width: 320, height: capture.viewport.height });
        await settle(page);
        await assertNoHorizontalOverflow(page, `${capture.name} at 320px`);
      }
      console.log(`Captured ${capture.name}.png`);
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
        await page.locator(capture.ready).waitFor({ state: "visible" });
        await settle(page);
        await capture.afterReady?.(page);
        await settle(page);
        await page.screenshot({
          path: resolve(outputDirectory, `${capture.name}.png`),
          style: "nextjs-portal { display: none !important; }",
        });
        console.log(`Captured ${capture.name}.png`);
      } finally {
        await context.close();
      }
    }
  }
  if (portalMode) await capturePortalReferences(browser, portalCredentials());
} finally {
  await browser.close();
}
