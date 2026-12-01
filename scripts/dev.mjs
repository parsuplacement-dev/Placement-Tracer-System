import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, "..");
const node = process.execPath;
const apiPort = Number(process.env.API_PORT ?? 3001);

let shuttingDown = false;
const children = [];

function startProcess(name, args) {
  const child = spawn(node, args, {
    cwd: projectRoot,
    env: process.env,
    stdio: "inherit",
  });

  child.on("error", (error) => {
    console.error(`${name} failed to start:`, error);
    shutdown(1);
  });
  child.on("exit", (code, signal) => {
    if (!shuttingDown) {
      console.error(
        `${name} exited (${signal ?? code ?? "unknown"}); stopping the other services.`,
      );
      shutdown(code && code !== 0 ? code : 1);
    }
  });

  children.push(child);
  return child;
}

async function waitForApi(child) {
  const deadline = Date.now() + 30_000;
  let lastFailure = "no health response";

  while (!shuttingDown && Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error("Fastify exited before becoming ready.");
    }

    try {
      const response = await fetch(`http://127.0.0.1:${apiPort}/api/health`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (response.ok) {
        const health = await response.json();
        if (health?.success && health?.data?.status === "ok") return;
        lastFailure = "health endpoint returned an unexpected response";
      } else {
        lastFailure = `health endpoint returned HTTP ${response.status}`;
      }
    } catch (error) {
      lastFailure = error instanceof Error ? error.message : String(error);
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  if (!shuttingDown) {
    throw new Error(
      `Fastify did not become ready within 30 seconds: ${lastFailure}`,
    );
  }
}

function shutdown(exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  process.exitCode = exitCode;
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
if (process.platform === "win32") {
  process.on("SIGBREAK", () => shutdown(0));
}

try {
  const api = startProcess("Fastify API", [
    "--experimental-strip-types",
    "--watch",
    "backend/server.ts",
  ]);
  await waitForApi(api);

  if (!shuttingDown) {
    startProcess("Vite frontend", [
      resolve(projectRoot, "node_modules/vite/bin/vite.js"),
    ]);
  }
} catch (error) {
  console.error("Failed to start the development environment:", error);
  shutdown(1);
}
