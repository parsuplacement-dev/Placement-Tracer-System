import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { registerSpa } from "./serve-spa.ts";

const distRoot = await mkdtemp(join(tmpdir(), "placement-tracer-spa-"));
const html = "<!doctype html><title>Placement Tracer</title>";
const app = Fastify({ logger: false });

before(async () => {
  await mkdir(join(distRoot, "assets"));
  await writeFile(join(distRoot, "index.html"), html);
  await writeFile(join(distRoot, "assets", "app-12345678.js"), "export {};");
  await writeFile(
    join(distRoot, "sw.js"),
    "self.addEventListener('install', () => {});",
  );
  app.get("/api/present", async () => ({ success: true }));
  await registerSpa(app, distRoot);
  await app.ready();
});

after(async () => {
  await app.close();
  await rm(distRoot, { recursive: true, force: true });
});

describe("Vite SPA serving", () => {
  it("serves the entry document and static assets", async () => {
    const home = await app.inject({ method: "GET", url: "/" });
    const asset = await app.inject({
      method: "GET",
      url: "/assets/app-12345678.js",
    });
    const serviceWorker = await app.inject({
      method: "GET",
      url: "/sw.js",
    });

    assert.equal(home.statusCode, 200);
    assert.equal(home.body, html);
    assert.equal(home.headers["cache-control"], "no-cache");
    assert.equal(asset.statusCode, 200);
    assert.equal(asset.body, "export {};");
    assert.equal(
      asset.headers["cache-control"],
      "public, max-age=31536000, immutable",
    );
    assert.equal(serviceWorker.statusCode, 200);
    assert.equal(
      serviceWorker.headers["cache-control"],
      "no-cache, no-store, must-revalidate",
    );
    assert.equal(serviceWorker.headers["service-worker-allowed"], "/");
  });

  it("serves the entry document for client-side deep links", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/admin/studies",
      headers: { accept: "text/html" },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.body, html);
  });

  it("keeps API routes and API 404s out of the SPA fallback", async () => {
    const route = await app.inject({ method: "GET", url: "/api/present" });
    const missingRoute = await app.inject({
      method: "GET",
      url: "/api/missing",
      headers: { accept: "text/html" },
    });

    assert.deepEqual(route.json(), { success: true });
    assert.equal(missingRoute.statusCode, 404);
    assert.deepEqual(missingRoute.json(), {
      success: false,
      message: "Not found",
    });
  });
});
