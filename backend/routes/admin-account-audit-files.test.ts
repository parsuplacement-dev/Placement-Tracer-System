import assert from "node:assert/strict";
import Fastify from "fastify";
import { after, before, describe, it } from "node:test";

process.env.SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "test-public-key";
process.env.SUPABASE_SECRET_KEY ??= "test-secret-key";

const [
  { default: adminAccountsRoutes },
  { default: adminAuditEventsRoutes },
  { default: adminFilesRoutes },
] = await Promise.all([
  import("./admin-accounts.ts"),
  import("./admin-audit-events.ts"),
  import("./admin-files.ts"),
]);

const app = Fastify({ logger: false });
app.register(adminAccountsRoutes, { prefix: "/api/admin/accounts" });
app.register(adminAuditEventsRoutes, { prefix: "/api/admin/audit-events" });
app.register(adminFilesRoutes, { prefix: "/api/admin/files" });

before(async () => {
  await app.ready();
});

after(async () => {
  await app.close();
});

describe("admin account, audit, and file route authentication", () => {
  const protectedRoutes = [
    { method: "GET" as const, url: "/api/admin/accounts" },
    { method: "GET" as const, url: "/api/admin/accounts/export" },
    {
      method: "GET" as const,
      url: "/api/admin/accounts/00000000-0000-0000-0000-000000000001",
    },
    {
      method: "PATCH" as const,
      url: "/api/admin/accounts/00000000-0000-0000-0000-000000000001",
      payload: { name: "Changed name" },
    },
    {
      method: "DELETE" as const,
      url: "/api/admin/accounts/00000000-0000-0000-0000-000000000001",
      payload: { confirmation: "DELETE A1B2C3D4" },
    },
    { method: "GET" as const, url: "/api/admin/audit-events" },
    { method: "GET" as const, url: "/api/admin/audit-events/export" },
    { method: "GET" as const, url: "/api/admin/files" },
    { method: "POST" as const, url: "/api/admin/files/sync" },
    { method: "POST" as const, url: "/api/admin/files/folder", payload: {} },
    { method: "GET" as const, url: "/api/admin/files/folders?current=root" },
    {
      method: "POST" as const,
      url: "/api/admin/files/generate",
      payload: { academicYear: "2026-2027" },
    },
    { method: "POST" as const, url: "/api/admin/files/initialize" },
    {
      method: "POST" as const,
      url: "/api/admin/files/upload",
      headers: { "content-type": "multipart/form-data; boundary=admin-test" },
      payload: "--admin-test--\r\n",
    },
    {
      method: "PATCH" as const,
      url: "/api/admin/files/file-id",
      payload: { action: "rename", name: "renamed" },
    },
    { method: "DELETE" as const, url: "/api/admin/files/file-id" },
    {
      method: "GET" as const,
      url: "/api/admin/files/file-id/content",
    },
  ];

  for (const route of protectedRoutes) {
    it(`rejects anonymous ${route.method} ${route.url}`, async () => {
      const response = await app.inject(route);
      assert.equal(response.statusCode, 401);
      assert.equal(response.json().success, false);
    });
  }
});
