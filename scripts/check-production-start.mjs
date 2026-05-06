import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const timeoutMs = Number.parseInt(process.env.PRODUCTION_START_TIMEOUT_MS ?? "10000", 10);
const port = process.env.PORT ?? "33116";
const host = process.env.HOST ?? "127.0.0.1";
const healthUrl = `http://${host}:${port}/api/health`;

const child = spawn(process.execPath, ["dist/src/server.js"], {
  env: {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV ?? "production",
    HOST: host,
    PORT: port
  },
  stdio: ["ignore", "pipe", "pipe"]
});

let stdout = "";
let stderr = "";
let exited = false;

child.stdout.setEncoding("utf8");
child.stderr.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  stdout += chunk;
});
child.stderr.on("data", (chunk) => {
  stderr += chunk;
});
child.once("exit", () => {
  exited = true;
});

async function waitForHealth() {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (exited) {
      throw new Error("compiled server exited before becoming healthy");
    }

    try {
      const response = await fetch(healthUrl);
      if (response.ok) {
        return;
      }
    } catch {
      // Server may still be binding its port.
    }

    await delay(250);
  }

  throw new Error(`compiled server did not become healthy within ${timeoutMs}ms`);
}

async function stopChild() {
  if (exited) {
    return;
  }

  child.kill("SIGTERM");
  const deadline = Date.now() + 5000;
  while (!exited && Date.now() < deadline) {
    await delay(100);
  }

  if (!exited) {
    child.kill("SIGKILL");
  }
}

try {
  await waitForHealth();
  console.log(JSON.stringify({ status: "ok", healthUrl }));
} catch (error) {
  console.error(JSON.stringify({
    status: "failed",
    message: error instanceof Error ? error.message : String(error),
    stdout,
    stderr
  }, null, 2));
  process.exitCode = 1;
} finally {
  await stopChild();
}
