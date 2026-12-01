import assert from "node:assert/strict";
import Fastify from "fastify";
import { after, before, describe, it } from "node:test";
import formResponseDocumentsRoutes from "./form-response-documents.ts";

process.env.SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "test-public-key";

const app = Fastify({ logger: false });
app.register(formResponseDocumentsRoutes, {
  prefix: "/api/form-responses",
});

before(async () => {
  await app.ready();
});

after(async () => {
  await app.close();
});

describe("form response document API", () => {
  it("keeps the legacy upload endpoint permanently gone", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/form-responses/response-id/documents",
    });

    assert.equal(response.statusCode, 410);
    assert.deepEqual(response.json(), {
      success: false,
      message:
        "This upload method is no longer available. Refresh the page and try again.",
    });
  });

  it("requires a user session for every protected document operation", async () => {
    const protectedRoutes = [
      {
        method: "DELETE" as const,
        url: "/api/form-responses/response-id/documents/document-id",
      },
      {
        method: "POST" as const,
        url: "/api/form-responses/response-id/documents/upload-session",
      },
      {
        method: "POST" as const,
        url: "/api/form-responses/response-id/documents/upload-session/session-id/finalize",
      },
    ];

    for (const route of protectedRoutes) {
      const response = await app.inject(route);
      assert.equal(response.statusCode, 401, `${route.method} ${route.url}`);
    }
  });
});
