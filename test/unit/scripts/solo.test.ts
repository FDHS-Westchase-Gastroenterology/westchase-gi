import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { text } from "node:stream/consumers";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { z } from "zod";

const SCRIPT = fileURLToPath(new URL("../../../scripts/solo.mjs", import.meta.url));

/** A command that holds its turn until its standard input closes. */
const HOLD = ["-e", "console.log('started'); process.stdin.resume();"];

/** Listens on a free loopback port and answers every connection with `greeting`. */
async function listen(greeting: string) {
  const server = createServer((socket) => {
    socket.end(greeting);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = z.object({ port: z.number() }).parse(server.address());
  return { server, port };
}

async function freePort() {
  const { server, port } = await listen("");
  server.close();
  await once(server, "close");
  return port;
}

function solo(port: number, command: readonly string[]) {
  // `npm run gates` runs this file inside its own turn; these processes must not inherit it.
  const { SOLO_HELD: _held, ...env } = process.env;
  const child = spawn(process.execPath, [SCRIPT, process.execPath, ...command], {
    env: { ...env, SOLO_PORT: String(port) },
  });
  const exit = once(child, "exit");
  return { child, exit, stdout: text(child.stdout), stderr: text(child.stderr) };
}

/** Starts a holder and resolves once its command is running. */
async function hold(port: number) {
  const holder = solo(port, HOLD);
  await once(holder.child.stdout, "data");
  return holder;
}

void describe("solo", { concurrency: true, timeout: 20_000 }, () => {
  void it("makes a second command wait until the first one ends", async () => {
    const port = await freePort();
    const holder = await hold(port);
    const waiter = solo(port, ["-e", "console.log('ran')"]);

    await once(waiter.child.stderr, "data");
    assert.equal(waiter.child.exitCode, null);

    holder.child.stdin.end();
    assert.deepEqual(await holder.exit, [0, null]);
    assert.deepEqual(await waiter.exit, [0, null]);
    assert.equal(await waiter.stdout, "ran\n");
    assert.match(await waiter.stderr, /^solo: waiting for .+ \(pid \d+\)\n$/);
  });

  void it("frees the turn when the holder is killed outright", async () => {
    const port = await freePort();
    const holder = await hold(port);
    const waiter = solo(port, ["-e", "console.log('ran')"]);
    await once(waiter.child.stderr, "data");

    holder.child.kill("SIGKILL");
    assert.deepEqual(await waiter.exit, [0, null]);
    assert.equal(await waiter.stdout, "ran\n");
  });

  void it("runs a command inside a turn without waiting for its parent", async () => {
    const run = solo(await freePort(), [SCRIPT, process.execPath, "-e", "console.log('ran')"]);
    assert.deepEqual(await run.exit, [0, null]);
    assert.equal(await run.stdout, "ran\n");
    assert.equal(await run.stderr, "");
  });

  void it("runs anyway when another program owns the port", async () => {
    const { server, port } = await listen("220 mail.example.test\r\n");
    const run = solo(port, ["-e", "console.log('ran')"]);
    assert.deepEqual(await run.exit, [0, null]);
    assert.equal(await run.stdout, "ran\n");
    assert.match(await run.stderr, /running without a turn \(stranger\)/);
    server.close();
  });

  void it("passes on the command's exit status", async () => {
    const run = solo(await freePort(), ["-e", "process.exit(3)"]);
    assert.deepEqual(await run.exit, [3, null]);
  });
});
