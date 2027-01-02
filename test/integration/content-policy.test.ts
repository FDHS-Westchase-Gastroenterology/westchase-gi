import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { setTimeout as pause } from "node:timers/promises";

import { chromium } from "@playwright/test";
import type { Browser } from "@playwright/test";

import { portalPolicy } from "@/platform/http/portal-policy";

/* The portal's content policy as a real browser applies it. A page holds a fictional patient's
   name, and tries to take it to another server in every way a page has. The same page without
   the policy gets through each time, so an attempt that never worked can't pass for a blocked one. */

const PATIENT = "Pat Example";
const NONCE = "bm9uY2Utb2YtYS10ZXN0";

/** Each way out, as a script on the page would take it. `out(way)` is an address elsewhere. */
const WAYS = {
  request: `fetch(out("request"), { mode: "no-cors" }).catch(() => undefined);`,
  beacon: `navigator.sendBeacon(out("beacon"), "1");`,
  events: `new EventSource(out("events"));`,
  socket: `new WebSocket(out("socket").replace("http:", "ws:"));`,
  picture: `new Image().src = out("picture");`,
  script: `add("script", { src: out("script") });`,
  style: `add("link", { rel: "stylesheet", href: out("style") });`,
  frame: `add("iframe", { src: out("frame") });`,
  object: `add("object", { data: out("object") });`,
  worker: `new Worker(URL.createObjectURL(new Blob([\`importScripts("\${out("worker")}")\`])));`,
  form: `add("form", { action: out("form"), method: "post", target: "inner" }).submit();`,
} as const;

async function listen(server: Server): Promise<string> {
  await new Promise<void>((settle) => {
    server.listen(0, "127.0.0.1", settle);
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

void describe("a page of the portal in a browser", () => {
  let browser: Browser;
  let portal: string;
  let elsewhere: string;
  const arrived = new Set<string>();

  const page = () => `<!doctype html><title>Patient</title><p id="patient">${PATIENT}</p>
    <iframe name="inner"></iframe>
    <script>document.documentElement.dataset.injected = "ran";</script>
    <button id="attribute" onclick="document.documentElement.dataset.attribute = 'ran'">Press</button>
    <script nonce="${NONCE}">
      const patient = document.getElementById("patient").textContent;
      const out = (way) => "${elsewhere}/" + way + "?name=" + encodeURIComponent(patient);
      const add = (tag, values) => {
        const element = Object.assign(document.createElement(tag), values);
        document.body.append(element);
        return element;
      };
      const attempt = (work) => { try { work(); } catch {} };
      ${Object.values(WAYS)
        .map((way) => `attempt(() => { ${way} });`)
        .join("\n      ")}
      document.documentElement.dataset.own = "ran";
    </script>
    <script nonce="${NONCE}" src="/own.js"></script>`;

  const away = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://elsewhere.invalid");
    if (url.searchParams.get("name") === PATIENT) arrived.add(url.pathname.slice(1));
    response.end();
  });
  // A socket's first request asks for another protocol, and gets here instead.
  away.on("upgrade", (request, socket) => {
    if ((request.url ?? "").startsWith("/socket?name=")) arrived.add("socket");
    socket.destroy();
  });
  const home = createServer((request, response) => {
    if (request.url === "/own.js") {
      response.setHeader("content-type", "text/javascript");
      response.end(`document.documentElement.dataset.file = "ran";`);
      return;
    }
    response.setHeader("content-type", "text/html");
    if (request.url === "/admin") {
      response.setHeader("content-security-policy", portalPolicy(NONCE));
    }
    response.end(page());
  });

  before(async () => {
    [portal, elsewhere] = await Promise.all([listen(home), listen(away)]);
    browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    });
  });
  after(async () => {
    await browser.close();
    for (const server of [home, away]) {
      server.closeAllConnections();
      server.close();
    }
  });

  /** Opens the page, presses its button, and answers which scripts ran and what got away. */
  async function visit(path: string) {
    arrived.clear();
    const tab = await browser.newPage();
    await tab.goto(portal + path);
    await tab.click("#attribute");
    // Long enough for the slowest way out, which starts a thread first.
    await pause(1500);
    const ran = await tab.evaluate(() => Object.keys(document.documentElement.dataset));
    await tab.close();
    return { ran: ran.toSorted(), arrived: [...arrived].toSorted() };
  }

  void it("would get a name out in each of these ways without the policy", async () => {
    assert.deepEqual(await visit("/unguarded"), {
      ran: ["attribute", "file", "injected", "own"],
      arrived: Object.keys(WAYS).toSorted(),
    });
  });

  void it("gets it out in none with the policy, and runs only the app's own scripts", async () => {
    assert.deepEqual(await visit("/admin"), { ran: ["file", "own"], arrived: [] });
  });
});
