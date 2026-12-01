import type { FastifyPluginAsync } from "fastify";
import { authorizeApiUser } from "../auth/authorization.ts";
import {
  InvalidAccountQueryError,
  parseAccountQuery,
} from "../../lib/admin/account-query.ts";
import { isValidConfirmationPhrase } from "../../lib/confirmation-code.ts";
import { deleteAccountDraftResponses } from "../../lib/forms/account-role-change.ts";
import {
  exportAccountsCsv,
  getAccountExportRows,
} from "../../lib/exports/accounts.ts";
import { createStyledWorkbook } from "../../lib/exports/excel.ts";
import { isValidOrganizationGrant } from "../../lib/programs/catalog.ts";
import {
  recordAdminAuditEvent,
  recordAdminAuditEventSafely,
} from "../repositories/admin-audit.ts";
import {
  deleteAccount,
  getAccount,
  listAccounts,
  replaceAccountAccess,
  setAccountEnabled,
  updateAccountName,
} from "../../lib/repositories/accounts.repository.ts";
import {
  COORDINATOR_SCOPE_TYPES,
  ROLES,
  type CoordinatorScopeGrant,
  type CoordinatorScopeType,
  type Role,
} from "../../types/roles.ts";

const adminAccountsRoutes: FastifyPluginAsync = async (app) => {
  app.get("/", async (request, reply) => {
    try {
      const user = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
      if (!user) return;
      const query = parseAccountQuery(
        new URL(request.url, "http://localhost").searchParams,
      );
      const result = await listAccounts(query);
      return { success: true, ...result };
    } catch (error) {
      return reply
        .code(error instanceof InvalidAccountQueryError ? 400 : 500)
        .send({
          success: false,
          message:
            error instanceof InvalidAccountQueryError
              ? error.message
              : "Failed to load accounts.",
        });
    }
  });

  app.get("/export", async (request, reply) => {
    const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
    if (!admin) return;
    const format =
      new URL(request.url, "http://localhost").searchParams.get("format") ??
      "csv";
    if (format !== "csv" && format !== "xlsx") {
      return reply
        .code(400)
        .send({ success: false, message: "Invalid export format." });
    }

    try {
      const now = new Date();
      const pad = (value: number) => value.toString().padStart(2, "0");
      const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
      const rows = await getAccountExportRows();
      await recordAdminAuditEvent(admin, {
        action: "accounts.exported",
        targetType: "account_collection",
        metadata: { format, rowCount: rows.length },
      });

      reply.header("cache-control", "no-store");
      if (format === "xlsx") {
        const workbook = await createStyledWorkbook("Accounts", rows);
        return reply
          .header(
            "content-type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          )
          .header(
            "content-disposition",
            `attachment; filename="EXPORTED-ACCOUNTS-${timestamp}.xlsx"`,
          )
          .send(Buffer.from(workbook));
      }

      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header(
          "content-disposition",
          `attachment; filename="EXPORTED-ACCOUNTS-${timestamp}.csv"`,
        )
        .send(exportAccountsCsv(rows));
    } catch (error) {
      request.log.error({ err: error }, "Failed to export accounts");
      return reply
        .code(500)
        .send({ success: false, message: "Failed to export accounts." });
    }
  });

  app.get("/:id", async (request, reply) => {
    const auth = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      return { success: true, account: await getAccount(id) };
    } catch {
      return reply
        .code(500)
        .send({ success: false, message: "Failed to load account details." });
    }
  });

  app.patch("/:id", async (request, reply) => {
    const auth = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      const body = (request.body ?? {}) as {
        action?: unknown;
        confirmation?: unknown;
        name?: unknown;
        role?: unknown;
        coordinatorGrants?: unknown;
      };

      if (
        body.action === "set_access" ||
        body.action === "promote" ||
        body.action === "demote"
      ) {
        const requestedRole =
          body.action === "promote"
            ? ROLES.ADMIN
            : body.action === "demote"
              ? ROLES.ALUMNI
              : body.role;
        const validRoles = new Set<Role>([
          ROLES.ADMIN,
          ROLES.COORDINATOR,
          ROLES.ALUMNI,
        ]);
        if (!validRoles.has(requestedRole as Role)) {
          return reply
            .code(400)
            .send({ success: false, message: "Select a valid account role." });
        }
        const targetRole = requestedRole as Role;
        const account = await getAccount(id);
        const expectedConfirmation =
          account.role === targetRole && targetRole === ROLES.COORDINATOR
            ? "UPDATE COORDINATOR ACCESS"
            : targetRole === ROLES.ADMIN
              ? "PROMOTE TO ADMIN"
              : targetRole === ROLES.COORDINATOR
                ? "PROMOTE TO COORDINATOR"
                : "DEMOTE TO ALUMNI";

        if (
          !isValidConfirmationPhrase(body.confirmation, expectedConfirmation)
        ) {
          return reply.code(400).send({
            success: false,
            message: "The role-change confirmation is invalid.",
          });
        }
        if (auth.id === id && targetRole !== ROLES.ADMIN) {
          return reply.code(400).send({
            success: false,
            message: "You cannot demote your own account.",
          });
        }
        if (account.role === targetRole && targetRole !== ROLES.COORDINATOR) {
          return reply.code(409).send({
            success: false,
            message: `This account is already ${targetRole}.`,
          });
        }

        const rawGrants =
          targetRole === ROLES.COORDINATOR ? body.coordinatorGrants : [];
        if (!Array.isArray(rawGrants)) {
          return reply.code(400).send({
            success: false,
            message: "Coordinator assignments are required.",
          });
        }
        if (rawGrants.length > 100) {
          return reply.code(400).send({
            success: false,
            message: "Coordinator assignments cannot exceed 100 entries.",
          });
        }

        const scopeTypes = new Set<CoordinatorScopeType>(
          Object.values(COORDINATOR_SCOPE_TYPES),
        );
        const coordinatorGrants: CoordinatorScopeGrant[] = [];
        for (const value of rawGrants) {
          if (!value || typeof value !== "object" || Array.isArray(value)) {
            return reply.code(400).send({
              success: false,
              message: "A coordinator assignment is invalid.",
            });
          }
          const grant = value as Record<string, unknown>;
          const normalized: CoordinatorScopeGrant = {
            scopeType: grant.scopeType as CoordinatorScopeType,
            campus: typeof grant.campus === "string" ? grant.campus.trim() : "",
            college:
              typeof grant.college === "string" && grant.college.trim()
                ? grant.college.trim()
                : null,
            program:
              typeof grant.program === "string" && grant.program.trim()
                ? grant.program.trim()
                : null,
          };
          if (
            !scopeTypes.has(normalized.scopeType) ||
            !isValidOrganizationGrant(normalized)
          ) {
            return reply.code(400).send({
              success: false,
              message: "A coordinator assignment is invalid.",
            });
          }
          coordinatorGrants.push(normalized);
        }
        const uniqueGrants = [
          ...new Map(
            coordinatorGrants.map((grant) => [
              [
                grant.scopeType,
                grant.campus,
                grant.college,
                grant.program,
              ].join("\u0000"),
              grant,
            ]),
          ).values(),
        ];
        if (targetRole === ROLES.COORDINATOR && uniqueGrants.length === 0) {
          return reply.code(400).send({
            success: false,
            message: "Add at least one coordinator assignment.",
          });
        }

        const roleChanged = account.role !== targetRole;
        const updatedAccount = await replaceAccountAccess({
          id,
          role: targetRole,
          coordinatorGrants: uniqueGrants,
          actorUserId: auth.id,
        });
        const deletedDrafts = roleChanged
          ? await deleteAccountDraftResponses(id)
          : 0;
        await recordAdminAuditEventSafely(auth, {
          action: "account.role_changed",
          targetType: "account",
          targetId: id,
          metadata: {
            previousRole: account.role,
            role: targetRole,
            previousCoordinatorGrants: account.coordinatorGrants,
            coordinatorGrants: uniqueGrants,
            deletedDrafts,
          },
        });
        return {
          success: true,
          account: updatedAccount,
          message:
            targetRole === ROLES.ADMIN
              ? "Account promoted to administrator."
              : targetRole === ROLES.COORDINATOR
                ? `${roleChanged ? "Account promoted" : "Access updated"} with ${uniqueGrants.length} coordinator assignment${uniqueGrants.length === 1 ? "" : "s"}.`
                : "Account changed to an alumni account.",
        };
      }

      const name = typeof body.name === "string" ? body.name : "";
      if (!name.trim()) {
        return reply.code(400).send({
          success: false,
          message: "Name is required.",
        });
      }
      await updateAccountName(id, name.trim());
      await recordAdminAuditEventSafely(auth, {
        action: "account.name_changed",
        targetType: "account",
        targetId: id,
      });
      return { success: true, message: "Account updated successfully." };
    } catch {
      return reply
        .code(500)
        .send({ success: false, message: "Failed to update account." });
    }
  });

  app.delete("/:id", async (request, reply) => {
    const auth = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      const body = (request.body ?? null) as { confirmation?: unknown } | null;
      if (!isValidConfirmationPhrase(body?.confirmation, "DELETE")) {
        return reply.code(400).send({
          success: false,
          message: "The deletion confirmation is invalid.",
        });
      }
      const account = await getAccount(id);
      if (account.role !== ROLES.ALUMNI) {
        return reply.code(409).send({
          success: false,
          message: "Privileged accounts must be demoted before deletion.",
        });
      }
      if (auth.id === id) {
        return reply.code(400).send({
          success: false,
          message: "You cannot delete your own account.",
        });
      }

      await setAccountEnabled(id, false);
      let deletedDrafts = 0;
      try {
        deletedDrafts = await deleteAccountDraftResponses(id);
        await deleteAccount(id);
      } catch (error) {
        await setAccountEnabled(id, true).catch(() => undefined);
        throw error;
      }
      await recordAdminAuditEventSafely(auth, {
        action: "account.deleted",
        targetType: "account",
        targetId: id,
        metadata: { deletedDrafts },
      });
      return {
        success: true,
        message: `Account deleted successfully. ${deletedDrafts} draft response${deletedDrafts === 1 ? " was" : "s were"} permanently deleted.`,
      };
    } catch {
      return reply
        .code(500)
        .send({ success: false, message: "Failed to delete account." });
    }
  });
};

export default adminAccountsRoutes;
