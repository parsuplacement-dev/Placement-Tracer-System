import type { FastifyPluginAsync } from "fastify";
import { authorizeApiUser } from "../auth/authorization.ts";
import {
  exportAdminAuditCsv,
  getAdminAuditExportRows,
  listAdminAuditEvents,
  recordAdminAuditEvent,
} from "../repositories/admin-audit.ts";
import { ROLES } from "../../types/roles.ts";

const CATEGORIES = new Set([
  "account",
  "authentication",
  "document",
  "file",
  "response",
  "study",
]);

function positiveInteger(value: string | null, fallback: number) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const adminAuditEventsRoutes: FastifyPluginAsync = async (app) => {
  app.get("/", async (request, reply) => {
    const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
    if (!admin) return;
    try {
      const searchParams = new URL(request.url, "http://localhost")
        .searchParams;
      const page = positiveInteger(searchParams.get("page"), 1);
      const limit = Math.min(
        50,
        positiveInteger(searchParams.get("limit"), 10),
      );
      const search =
        searchParams.get("search")?.trim().slice(0, 100) || undefined;
      const requestedCategory = searchParams.get("category")?.trim();
      const category =
        requestedCategory && CATEGORIES.has(requestedCategory)
          ? requestedCategory
          : undefined;

      const result = await listAdminAuditEvents({
        page,
        limit,
        search,
        category,
      });
      reply.header("cache-control", "no-store");
      return { success: true, ...result };
    } catch (error) {
      request.log.error({ err: error }, "Failed to load security audit events");
      return reply
        .code(500)
        .header("cache-control", "no-store")
        .send({ success: false, message: "Failed to load the activity log." });
    }
  });

  app.get("/export", async (request, reply) => {
    const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
    if (!admin) return;
    try {
      const searchParams = new URL(request.url, "http://localhost")
        .searchParams;
      const format = searchParams.get("format") ?? "csv";
      if (format !== "csv") {
        return reply
          .code(400)
          .send({ success: false, message: "Invalid export format." });
      }

      const search =
        searchParams.get("search")?.trim().slice(0, 100) || undefined;
      const requestedCategory = searchParams.get("category")?.trim();
      const category =
        requestedCategory && CATEGORIES.has(requestedCategory)
          ? requestedCategory
          : undefined;
      const rows = await getAdminAuditExportRows({ search, category });
      await recordAdminAuditEvent(admin, {
        action: "activity_log.exported",
        targetType: "security_audit_event_collection",
        metadata: {
          format,
          rowCount: rows.length,
          ...(search ? { search } : {}),
          ...(category ? { category } : {}),
        },
      });
      const now = new Date();
      const pad = (value: number) => value.toString().padStart(2, "0");
      const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header(
          "content-disposition",
          `attachment; filename="ACTIVITY-LOG-${timestamp}.csv"`,
        )
        .header("cache-control", "no-store")
        .send(exportAdminAuditCsv(rows));
    } catch (error) {
      request.log.error(
        { err: error },
        "Failed to export security audit events",
      );
      return reply.code(500).header("cache-control", "no-store").send({
        success: false,
        message: "Failed to export the activity log.",
      });
    }
  });
};

export default adminAuditEventsRoutes;
