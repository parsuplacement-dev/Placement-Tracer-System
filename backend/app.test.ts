import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

process.env.SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "test-public-key";

const { buildApi } = await import("./app.ts");
const { frontendOrigin } = await import("./auth/session.ts");
const app = buildApi({ logger: false });

before(async () => {
  await app.ready();
});

after(async () => {
  await app.close();
});

describe("API foundation", () => {
  it("uses PUBLIC_APP_URL as the redirect origin", () => {
    const previousPublicUrl = process.env.PUBLIC_APP_URL;
    const previousVercel = process.env.VERCEL;
    const previousVercelUrl = process.env.VERCEL_URL;
    process.env.PUBLIC_APP_URL = "https://app.example.test/base-path";
    process.env.VERCEL = "1";
    process.env.VERCEL_URL = "deployment.example.vercel.app";

    try {
      assert.equal(frontendOrigin(), "https://app.example.test");
    } finally {
      if (previousPublicUrl === undefined) delete process.env.PUBLIC_APP_URL;
      else process.env.PUBLIC_APP_URL = previousPublicUrl;
      if (previousVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = previousVercel;
      if (previousVercelUrl === undefined) delete process.env.VERCEL_URL;
      else process.env.VERCEL_URL = previousVercelUrl;
    }
  });

  it("exposes a health endpoint", async () => {
    const response = await app.inject({ method: "GET", url: "/api/health" });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      success: true,
      data: { status: "ok" },
    });
    assert.match(
      response.headers["content-security-policy"] ?? "",
      /connect-src 'self' https:\/\/\*\.supabase\.co/,
    );
    assert.equal(
      response.headers["referrer-policy"],
      "strict-origin-when-cross-origin",
    );
    assert.equal(response.headers["x-frame-options"], "DENY");
    assert.equal(
      response.headers["permissions-policy"],
      "camera=(), microphone=(), geolocation=(), browsing-topics=()",
    );
  });

  it("rejects state-changing requests from an untrusted origin", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/health",
      headers: { origin: "https://untrusted.example" },
    });

    assert.equal(response.statusCode, 403);
  });

  it("does not grant credentialed CORS to an untrusted origin", async () => {
    const response = await app.inject({
      method: "OPTIONS",
      url: "/api/health",
      headers: {
        origin: "https://untrusted.example",
        "access-control-request-method": "GET",
      },
    });

    assert.equal(response.headers["access-control-allow-origin"], undefined);
  });

  it("allows same-origin Vercel deployment URLs for browser requests", async () => {
    const previousVercel = process.env.VERCEL;
    const previousUrl = process.env.VERCEL_URL;
    process.env.VERCEL = "1";
    process.env.VERCEL_URL = "tracer-preview.vercel.app";
    const vercelApp = buildApi({ logger: false });

    try {
      await vercelApp.ready();
      const response = await vercelApp.inject({
        method: "POST",
        url: "/api/health",
        headers: { origin: "https://tracer-preview.vercel.app" },
      });

      assert.notEqual(response.statusCode, 403);
      assert.equal(
        response.headers["access-control-allow-origin"],
        "https://tracer-preview.vercel.app",
      );
    } finally {
      await vercelApp.close();
      if (previousVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = previousVercel;
      if (previousUrl === undefined) delete process.env.VERCEL_URL;
      else process.env.VERCEL_URL = previousUrl;
    }
  });

  it("applies relaxed rate limits at the API boundary", async () => {
    const rateLimitApp = buildApi({ logger: false });
    await rateLimitApp.ready();

    try {
      for (let request = 0; request < 120; request += 1) {
        await rateLimitApp.inject({
          method: "GET",
          url: "/api/auth/unregistered",
        });
      }

      const response = await rateLimitApp.inject({
        method: "GET",
        url: "/api/auth/unregistered",
      });

      assert.equal(response.statusCode, 429);
      assert.equal(response.headers["ratelimit-limit"], "120");
      assert.equal(response.headers["ratelimit-remaining"], "0");
      assert.ok(response.headers["retry-after"]);
      assert.equal(response.headers["cache-control"], "private, no-store");

      const exportResponse = await rateLimitApp.inject({
        method: "GET",
        url: "/api/admin/accounts/export",
      });
      assert.equal(exportResponse.headers["ratelimit-limit"], "30");

      const mutationResponse = await rateLimitApp.inject({
        method: "POST",
        url: "/api/admin/accounts",
      });
      assert.equal(mutationResponse.headers["ratelimit-limit"], "300");
    } finally {
      await rateLimitApp.close();
    }
  });

  it("requires authentication for protected admin routes", async () => {
    const protectedRoutes = [
      {
        method: "GET" as const,
        url: "/api/admin/responses",
      },
      {
        method: "GET" as const,
        url: "/api/admin/studies",
      },
      {
        method: "POST" as const,
        url: "/api/admin/studies",
      },
      {
        method: "GET" as const,
        url: "/api/admin/responses/00000000-0000-0000-0000-000000000001",
      },
      {
        method: "PATCH" as const,
        url: "/api/admin/responses/00000000-0000-0000-0000-000000000001",
      },
      {
        method: "DELETE" as const,
        url: "/api/admin/responses/00000000-0000-0000-0000-000000000001",
      },
      {
        method: "PATCH" as const,
        url: "/api/admin/responses/00000000-0000-0000-0000-000000000001/import",
      },
      {
        method: "POST" as const,
        url: "/api/admin/responses/00000000-0000-0000-0000-000000000001/organize",
      },
      {
        method: "GET" as const,
        url: "/api/admin/responses/manual-draft",
      },
      {
        method: "GET" as const,
        url: "/api/admin/responses/export",
      },
      {
        method: "GET" as const,
        url: "/api/admin/accounts",
      },
      {
        method: "GET" as const,
        url: "/api/admin/accounts/export",
      },
      {
        method: "GET" as const,
        url: "/api/admin/accounts/00000000-0000-0000-0000-000000000001",
      },
      {
        method: "PATCH" as const,
        url: "/api/admin/accounts/00000000-0000-0000-0000-000000000001",
      },
      {
        method: "DELETE" as const,
        url: "/api/admin/accounts/00000000-0000-0000-0000-000000000001",
      },
      {
        method: "GET" as const,
        url: "/api/admin/audit-events",
      },
      {
        method: "GET" as const,
        url: "/api/admin/audit-events/export",
      },
      {
        method: "GET" as const,
        url: "/api/admin/files",
      },
      {
        method: "POST" as const,
        url: "/api/admin/files/folder",
      },
      {
        method: "GET" as const,
        url: "/api/admin/files/folders",
      },
      {
        method: "POST" as const,
        url: "/api/admin/files/generate",
      },
      {
        method: "POST" as const,
        url: "/api/admin/files/initialize",
      },
      {
        method: "POST" as const,
        url: "/api/admin/files/upload",
      },
      {
        method: "PATCH" as const,
        url: "/api/admin/files/file-id",
      },
      {
        method: "DELETE" as const,
        url: "/api/admin/files/file-id",
      },
      {
        method: "GET" as const,
        url: "/api/admin/files/file-id/content",
      },
      {
        method: "GET" as const,
        url: "/api/alumni/responses",
      },
      {
        method: "GET" as const,
        url: "/api/forms/graduate-tracer/active",
      },
      {
        method: "GET" as const,
        url: "/api/studies/00000000-0000-0000-0000-000000000001/response",
      },
      {
        method: "GET" as const,
        url: "/api/studies/00000000-0000-0000-0000-000000000001/responses",
      },
      {
        method: "PUT" as const,
        url: "/api/studies/00000000-0000-0000-0000-000000000001/response",
      },
      {
        method: "PUT" as const,
        url: "/api/studies/00000000-0000-0000-0000-000000000001/responses",
      },
      {
        method: "DELETE" as const,
        url: "/api/studies/00000000-0000-0000-0000-000000000001/response",
      },
      {
        method: "DELETE" as const,
        url: "/api/studies/00000000-0000-0000-0000-000000000001/responses",
      },
      {
        method: "POST" as const,
        url: "/api/admin/studies/00000000-0000-0000-0000-000000000001/responses/manual",
      },
      {
        method: "GET" as const,
        url: "/api/auth/me-id",
      },
      {
        method: "GET" as const,
        url: "/api/auth/me",
      },
      {
        method: "POST" as const,
        url: "/api/auth/signup",
      },
      {
        method: "POST" as const,
        url: "/api/auth/role-change-notice",
      },
      {
        method: "POST" as const,
        url: "/api/form-responses/00000000-0000-0000-0000-000000000001/documents/upload-session",
      },
      {
        method: "POST" as const,
        url: "/api/form-responses/00000000-0000-0000-0000-000000000001/documents/upload-session/00000000-0000-0000-0000-000000000002/finalize",
      },
      {
        method: "DELETE" as const,
        url: "/api/form-responses/00000000-0000-0000-0000-000000000001/documents/00000000-0000-0000-0000-000000000002",
      },
      {
        method: "PATCH" as const,
        url: "/api/admin/studies/00000000-0000-0000-0000-000000000001",
      },
      {
        method: "PATCH" as const,
        url: "/api/admin/studies/00000000-0000-0000-0000-000000000001/status",
      },
      {
        method: "POST" as const,
        url: "/api/admin/studies/00000000-0000-0000-0000-000000000001/archive",
      },
      {
        method: "DELETE" as const,
        url: "/api/admin/studies/00000000-0000-0000-0000-000000000001",
      },
    ];

    for (const route of protectedRoutes) {
      const response = await app.inject(route);
      assert.equal(response.statusCode, 401, `${route.method} ${route.url}`);
    }
  });

  it("preserves the retired single-request document upload response", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/form-responses/00000000-0000-0000-0000-000000000001/documents",
    });

    assert.equal(response.statusCode, 410);
    assert.equal(response.json().success, false);
  });
});
