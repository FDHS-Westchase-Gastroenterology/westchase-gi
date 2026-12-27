#!/usr/bin/env node
/**
 * One heavy command at a time on this machine, whichever worktree or agent starts it.
 *
 *   npm run solo -- npx next build
 *
 * `npm run gates` already runs through it. The turn is a listening socket on a fixed loopback port:
 * only one process can hold it, and the system frees it when that process ends, even by SIGKILL,
 * so there is no lock file to go stale. A waiter connects to the holder and wakes when the holder
 * goes away. The turn saves work and protects nothing, so whatever stops it from working (a
 * sandbox without sockets, another program on the port, a holder that never ends) prints a line
 * and lets the command run.
 */
import { spawn } from "node:child_process";
import { createConnection, createServer } from "node:net";
import { constants } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

const PORT = Number(process.env.SOLO_PORT ?? 29_224);
const HOST = "127.0.0.1";
const GREETING = "westchase-gi solo:";
const GREETING_TIMEOUT_MS = 10_000;
const MAX_WAIT_MS = 15 * 60_000;

/** Set for everything the holder starts, so a command inside a turn never waits for its parent. */
const HELD = "SOLO_HELD";

/** Resolves to null once this process holds the port, or to the error code that stopped it. */
function claim() {
  return new Promise((settle) => {
    const server = createServer((socket) => {
      socket.on("error", () => socket.destroy());
      socket.unref();
      socket.write(`${GREETING} ${process.cwd()} (pid ${process.pid})\n`);
    });
    server.once("error", (error) => settle(error.code ?? error.message));
    server.listen({ host: HOST, port: PORT }, () => {
      server.unref();
      settle(null);
    });
  });
}

/**
 * Waits until the holder goes away. Resolves to "gone", "stranger" when the port's owner does not
 * greet like this script, or "timeout".
 */
function waitForHolder(deadline, onHolder) {
  return new Promise((settle) => {
    const socket = createConnection({ host: HOST, port: PORT });
    let greeted = false;
    const finish = (outcome) => {
      clearTimeout(greetingTimer);
      clearTimeout(deadlineTimer);
      socket.destroy();
      settle(outcome);
    };
    const greetingTimer = setTimeout(() => finish("stranger"), GREETING_TIMEOUT_MS);
    const deadlineTimer = setTimeout(() => finish("timeout"), deadline - Date.now());
    socket.on("data", (chunk) => {
      if (greeted) return;
      const line = chunk.toString("utf8");
      if (!line.startsWith(GREETING)) {
        finish("stranger");
        return;
      }
      greeted = true;
      clearTimeout(greetingTimer);
      onHolder(line.slice(GREETING.length).trim());
    });
    // A refused or reset connection means the holder ended between the two calls.
    socket.on("error", () => finish("gone"));
    socket.on("close", () => finish("gone"));
  });
}

/** Resolves when this process may start its heavy work. */
async function takeTurn() {
  if (process.env[HELD] !== undefined) return;
  const deadline = Date.now() + MAX_WAIT_MS;
  let lastHolder = "";
  const announce = (holder) => {
    if (holder !== lastHolder) console.error(`solo: waiting for ${holder}`);
    lastHolder = holder;
  };
  for (;;) {
    const refusal = await claim();
    if (refusal === null) break;
    const outcome = refusal === "EADDRINUSE" ? await waitForHolder(deadline, announce) : refusal;
    if (outcome !== "gone" || Date.now() >= deadline) {
      console.error(`solo: running without a turn (${outcome})`);
      break;
    }
    await delay(50);
  }
  process.env[HELD] = "1";
}

async function main([command, ...args]) {
  if (command === undefined) {
    console.error("usage: npm run solo -- <command> [arguments]");
    process.exitCode = 2;
    return;
  }
  await takeTurn();
  const child = spawn(command, args, { stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => child.kill(signal));
  }
  child.on("error", (error) => {
    console.error(`solo: ${error.message}`);
    process.exitCode = 127;
  });
  child.on("exit", (status, signal) => {
    process.exitCode = status ?? 128 + constants.signals[signal];
  });
}

await main(process.argv.slice(2));
