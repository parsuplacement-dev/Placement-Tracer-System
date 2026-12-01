import assert from "node:assert/strict";
import Fastify from "fastify";
import { after, before, describe, it } from "node:test";

process.env.SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "test-public-key";
process.env.SUPABASE_SECRET_KEY ??= "test-secret-key";

const [{ default: adminResponsesRoutes }, { default: alumniResponsesRoutes }] =
  await Promise.all([
    import("./admin-responses.ts"),
    import("./alumni-responses.ts"),
  ]);

const app = Fastify({ logger: false });
app.register(adminResponsesRoutes, { prefix: "/api/admin/responses" });
app.register(alumniResponsesRoutes, { prefix: "/api/alumni" });

before(async () => {
  await app.ready();
});

after(async () => {
  await app.close();
});

describe("dashboard page-data authorization", () => {
  it("requires staff authentication for admin dashboard data", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/responses/dashboard",
    });

    assert.equal(response.statusCode, 401);
    assert.equal(response.json().success, false);
  });

  it("requires alumni authentication for alumni dashboard data", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/alumni/dashboard",
    });

    assert.equal(response.statusCode, 401);
    assert.equal(response.json().success, false);
  });
});
