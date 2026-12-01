import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { authorizeApiUser } from "../auth/authorization.ts";
import { createAdminClient, type ApiAuthUser } from "../auth/session.ts";
import {
  canAccessProgram,
  canManageManualResponse,
  canManageResponse,
  getAllowedProgramValues,
  isCoordinator,
} from "../../lib/auth/roles.ts";
import {
  InvalidResponseQueryError,
  parseAdminResponseQuery,
} from "../../lib/admin/response-query.ts";
import {
  listAdminResponseSummaries,
  mapAdminResponseSummary,
  type AdminResponseSummaryRow,
} from "../../lib/repositories/admin-response-summary.ts";
import {
  claimFormResponseDeletion,
  deleteFormResponse,
  getActiveFormResponse,
  getFormResponseDeletionStatus,
  getFormResponseForDeletion,
  getReadyFormResponseDocuments,
  getLatestOpenManualDraftForAdmin,
  markFormResponseDeletionFailed,
  setManualImportStatus,
  updateManualFormResponse,
} from "../repositories/form-response-views.ts";
import { getStudyContext } from "../repositories/form-context.ts";
import { formResponseToSurvey } from "../../lib/forms/form-response-view.ts";
import { createStyledWorkbook } from "../../lib/exports/excel.ts";
import { stringify } from "csv-stringify/sync";
import { spreadsheetSafeRecord } from "../../lib/security/csv.ts";
import { ROLES } from "../../types/roles.ts";
import { deleteDriveFile } from "../google-drive/response-document-files.ts";
import {
  deleteResponseDriveData,
  organizeResponseDriveFolder,
} from "../google-drive/response-lifecycle.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function recordResponseAudit(
  request: FastifyRequest,
  user: ApiAuthUser,
  event: {
    action: string;
    targetId: string;
    metadata: Record<string, unknown>;
  },
) {
  const { error } = await createAdminClient()
    .from("security_audit_events")
    .insert({
      actor_user_id: user.id,
      actor_name: user.name,
      actor_email: user.email,
      action: event.action,
      target_type: "form_response",
      target_id: event.targetId,
      metadata: event.metadata,
    });
  if (error) {
    request.log.error(
      { err: error, action: event.action, targetId: event.targetId },
      "Failed to record response audit event",
    );
  }
}

const adminResponsesRoutes: FastifyPluginAsync = async (app) => {
  app.get("/dashboard", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [
      ROLES.ADMIN,
      ROLES.COORDINATOR,
    ]);
    if (!user) return;

    try {
      const admin = createAdminClient();
      const allowedProgramValues = getAllowedProgramValues(user);
      const [summaryResult, studyResult] = await Promise.all([
        admin.rpc("admin_dashboard_summary", {
          allowed_program_values: allowedProgramValues,
        }),
        admin
          .from("study_periods_with_status")
          .select("id, academic_year, title, status")
          .eq("status", "open")
          .order("academic_year", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      if (summaryResult.error) throw summaryResult.error;
      if (studyResult.error) throw studyResult.error;

      const summary = summaryResult.data as {
        study_counts: {
          study_period_id: string;
          response_count: number;
          submitted_count: number;
        }[];
        submitted_count: number;
        employment_counts: {
          employed: number;
          unemployed: number;
          never_employed: number;
        };
        program_counts: { program: string; count: number }[];
        recent_responses: AdminResponseSummaryRow[];
      } | null;
      if (!summary) throw new Error("Dashboard summary was empty.");

      reply.header("cache-control", "private, no-store, max-age=0");
      return {
        success: true,
        data: {
          openStudy: studyResult.data
            ? {
                id: studyResult.data.id,
                academicYear: studyResult.data.academic_year,
                title: studyResult.data.title,
                status: studyResult.data.status,
              }
            : null,
          summary: {
            studyCounts: summary.study_counts.map((counts) => ({
              study_period_id: counts.study_period_id,
              response_count: Number(counts.response_count),
              submitted_count: Number(counts.submitted_count),
            })),
            submittedCount: Number(summary.submitted_count),
            employmentCounts: {
              employed: Number(summary.employment_counts.employed),
              unemployed: Number(summary.employment_counts.unemployed),
              never_employed: Number(summary.employment_counts.never_employed),
            },
            programCounts: summary.program_counts.map(
              ({ program, count }) =>
                [program, Number(count)] as [string, number],
            ),
            recentResponses: summary.recent_responses.map(
              mapAdminResponseSummary,
            ),
          },
        },
      };
    } catch (error) {
      request.log.error({ err: error }, "Failed to load admin dashboard");
      return reply.code(500).send({
        success: false,
        message: "Failed to load the administration dashboard.",
      });
    }
  });

  app.get("/manual-draft", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [
      ROLES.ADMIN,
      ROLES.COORDINATOR,
    ]);
    if (!user) return;

    try {
      const admin = createAdminClient();
      const draft = await getLatestOpenManualDraftForAdmin(admin, user.id);
      if (!draft || !canManageResponse(user, draft.response)) {
        return { success: true, data: null };
      }

      const documents = await getReadyFormResponseDocuments(
        admin,
        draft.response.id,
      );
      return {
        success: true,
        data: {
          responseId: draft.response.id,
          studyId: draft.response.studyPeriodId,
          respondentEmail: draft.response.respondentEmail ?? "",
          importToken: draft.importToken,
          updatedAt: draft.response.updatedAt,
          response: formResponseToSurvey(draft.response, documents),
        },
      };
    } catch (error) {
      request.log.error({ err: error }, "Failed to load manual response draft");
      return reply.code(500).send({
        success: false,
        message: "Failed to load the manual response draft.",
      });
    }
  });

  app.get("/export", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [
      ROLES.ADMIN,
      ROLES.COORDINATOR,
    ]);
    if (!user) return;

    try {
      const { searchParams } = new URL(request.url, "http://localhost");
      const { filters } = parseAdminResponseQuery(searchParams);
      const format = searchParams.get("format") ?? "csv";
      if (format !== "csv" && format !== "xlsx") {
        throw new InvalidResponseQueryError("Invalid export format.");
      }

      const allowedProgramValues = getAllowedProgramValues(user);
      const admin = createAdminClient();
      const responseIds: string[] = [];
      let total = 0;
      let page = 1;
      do {
        const result = await listAdminResponseSummaries(admin, {
          filters,
          page,
          limit: 100,
          allowedProgramValues,
        });
        responseIds.push(...result.responses.map((response) => response.id));
        total = result.total;
        page += 1;
      } while (responseIds.length < total);

      type ExportResponseRow = {
        id: string;
        study_period_id: string;
        user_id: string | null;
        source: string;
        status: string;
        respondent_name: string | null;
        respondent_email: string | null;
        answers: Record<string, unknown>;
        submitted_at: string | null;
        created_at: string;
        updated_at: string;
      };
      let responseRows: ExportResponseRow[] = [];
      if (responseIds.length > 0) {
        const { data, error } = await admin
          .from("form_responses")
          .select(
            "id,study_period_id,user_id,source,status,respondent_name,respondent_email,answers,submitted_at,created_at,updated_at",
          )
          .in("id", responseIds);
        if (error) throw error;
        responseRows = (data ?? []) as ExportResponseRow[];
      }
      const responseOrder = new Map(
        responseIds.map((id, index) => [id, index]),
      );
      const rows = responseRows
        .map((response) => ({
          response,
          index: responseOrder.get(response.id) ?? 0,
        }))
        .sort((left, right) => left.index - right.index)
        .map(({ response }) => {
          const date = (value: string | null) =>
            value
              ? new Date(value).toLocaleString("en-PH", {
                  year: "numeric",
                  month: "2-digit",
                  day: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                  hour12: true,
                })
              : "";
          return spreadsheetSafeRecord({
            respondentName: response.respondent_name ?? "",
            respondentEmail: response.respondent_email ?? "",
            ...response.answers,
            status: response.status,
            source: response.source,
            responseId: response.id,
            studyPeriodId: response.study_period_id,
            userId: response.user_id ?? "",
            submittedAt: date(response.submitted_at),
            createdAt: date(response.created_at),
            updatedAt: date(response.updated_at),
          });
        });

      const audit = await admin.from("security_audit_events").insert({
        actor_user_id: user.id,
        actor_name: user.name,
        actor_email: user.email,
        action: "responses.exported",
        target_type: "response_collection",
        target_id: null,
        metadata: { format, rowCount: rows.length },
      });
      if (audit.error) throw audit.error;

      const now = new Date();
      const pad = (value: number) => value.toString().padStart(2, "0");
      const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
      reply.header("cache-control", "no-store");
      if (format === "xlsx") {
        const workbook = await createStyledWorkbook("Tracer Responses", rows);
        return reply
          .header(
            "content-type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          )
          .header(
            "content-disposition",
            `attachment; filename="TRACER-RESPONSES-${timestamp}.xlsx"`,
          )
          .send(new Uint8Array(workbook));
      }

      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header(
          "content-disposition",
          `attachment; filename="TRACER-RESPONSES-${timestamp}.csv"`,
        )
        .send(rows.length === 0 ? "" : stringify(rows, { header: true }));
    } catch (error) {
      if (error instanceof InvalidResponseQueryError) {
        return reply.code(400).send({ success: false, message: error.message });
      }
      request.log.error({ err: error }, "Failed to export responses");
      return reply.code(500).send({
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Failed to export responses.",
      });
    }
  });

  app.get("/", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [
      ROLES.ADMIN,
      ROLES.COORDINATOR,
    ]);
    if (!user) return;

    try {
      const { searchParams } = new URL(request.url, "http://localhost");
      const query = parseAdminResponseQuery(searchParams);
      const result = await listAdminResponseSummaries(createAdminClient(), {
        ...query,
        allowedProgramValues: getAllowedProgramValues(user),
      });

      reply.header("cache-control", "no-store, max-age=0");
      return { success: true, ...result };
    } catch (error) {
      if (error instanceof InvalidResponseQueryError) {
        return reply.code(400).send({ success: false, message: error.message });
      }

      request.log.error({ err: error }, "Failed to load admin responses");
      return reply
        .code(500)
        .send({ success: false, message: "Failed to load responses." });
    }
  });

  app.get("/:responseId", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [
      ROLES.ADMIN,
      ROLES.COORDINATOR,
    ]);
    if (!user) return;

    const { responseId } = request.params as { responseId: string };
    try {
      const admin = createAdminClient();
      const response = await getActiveFormResponse(admin, responseId);
      if (!response || !canManageResponse(user, response)) {
        return reply
          .code(404)
          .send({ success: false, message: "Response not found." });
      }

      const [documents, context] = await Promise.all([
        getReadyFormResponseDocuments(admin, response.id),
        admin
          .from("study_contexts")
          .select("status")
          .eq("id", response.studyPeriodId)
          .maybeSingle(),
      ]);
      if (context.error) throw context.error;

      return {
        success: true,
        response: formResponseToSurvey(response, documents),
        metadata: {
          source: response.source,
          respondentEmail: response.respondentEmail ?? "",
          studyStatus: context.data?.status ?? "closed",
        },
      };
    } catch (error) {
      request.log.error({ err: error, responseId }, "Failed to load response");
      return reply
        .code(500)
        .send({ success: false, message: "Failed to load response." });
    }
  });

  app.patch("/:responseId", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [
      ROLES.ADMIN,
      ROLES.COORDINATOR,
    ]);
    if (!user) return;

    const { responseId } = request.params as { responseId: string };
    try {
      const admin = createAdminClient();
      const existing = await getActiveFormResponse(admin, responseId);
      if (!existing || !canManageManualResponse(user, existing)) {
        return reply
          .code(404)
          .send({ success: false, message: "Manual response not found." });
      }

      const context = await getStudyContext(admin, existing.studyPeriodId);
      if (!context) {
        return reply
          .code(404)
          .send({ success: false, message: "Study period not found." });
      }
      const body = request.body as {
        respondentName?: unknown;
        respondentEmail?: unknown;
        answers?: unknown;
      } | null;
      if (!isObject(body?.answers)) {
        return reply
          .code(400)
          .send({ success: false, message: "Answers must be a valid object." });
      }
      if (
        isCoordinator(user) &&
        !canAccessProgram(user, body.answers.program)
      ) {
        return reply.code(403).send({
          success: false,
          message: "The selected program is outside your assignments.",
        });
      }

      const respondentName =
        typeof body.respondentName === "string"
          ? body.respondentName.trim()
          : "";
      const respondentEmail =
        typeof body.respondentEmail === "string"
          ? body.respondentEmail.trim()
          : "";
      if (respondentName.length > 300 || respondentEmail.length > 254) {
        return reply.code(400).send({
          success: false,
          message: "Manual response identity is too long.",
        });
      }
      const allowedKeys = new Set(
        context.definition.sections.flatMap((section) => section.fieldKeys),
      );
      const unknownKeys = Object.keys(body.answers).filter(
        (key) => !allowedKeys.has(key),
      );
      if (unknownKeys.length > 0) {
        return reply.code(400).send({
          success: false,
          message: "The response contains fields outside this form version.",
          errors: { unknownKeys },
        });
      }

      const updated = await updateManualFormResponse(admin, {
        responseId,
        respondentName: respondentName || undefined,
        respondentEmail: respondentEmail || undefined,
        answers: body.answers,
      });
      if (!updated) {
        return reply
          .code(404)
          .send({ success: false, message: "Manual response not found." });
      }

      await recordResponseAudit(request, user, {
        action: "response.manual_updated",
        targetId: responseId,
        metadata: { studyPeriodId: existing.studyPeriodId },
      });
      void organizeResponseDriveFolder(admin, updated).catch((error) => {
        request.log.error(
          { err: error, responseId },
          "Failed to reorganize the manual response",
        );
      });
      return { success: true, data: updated };
    } catch (error) {
      request.log.error(
        { err: error, responseId },
        "Failed to edit manual response",
      );
      return reply
        .code(500)
        .send({ success: false, message: "Failed to edit response." });
    }
  });

  app.delete("/:responseId", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [
      ROLES.ADMIN,
      ROLES.COORDINATOR,
    ]);
    if (!user) return;

    const { responseId } = request.params as { responseId: string };
    const admin = createAdminClient();
    try {
      const existing = await getFormResponseForDeletion(admin, responseId);
      if (!existing || !canManageResponse(user, existing)) {
        return reply
          .code(404)
          .send({ success: false, message: "Response not found." });
      }

      let response =
        existing.deletionStatus === "deleting"
          ? existing
          : await claimFormResponseDeletion(admin, responseId);
      for (let attempt = 0; !response && attempt < 20; attempt += 1) {
        const activeResponse = await getFormResponseForDeletion(
          admin,
          responseId,
        );
        if (
          !activeResponse ||
          activeResponse.driveOrganizationStatus !== "organizing"
        ) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
        response = await claimFormResponseDeletion(admin, responseId);
      }
      if (!response) {
        const deletionStatus = await getFormResponseDeletionStatus(
          admin,
          responseId,
        );
        return reply.code(deletionStatus ? 409 : 404).send({
          success: false,
          message: deletionStatus
            ? "This response is already being deleted."
            : "Response not found.",
        });
      }

      try {
        await deleteResponseDriveData(admin, response.id);
        await deleteFormResponse(admin, response.id);
      } catch (error) {
        await markFormResponseDeletionFailed(admin, response.id).catch(
          (markError) => {
            request.log.error(
              { err: markError, responseId },
              "Failed to mark response deletion for retry",
            );
          },
        );
        throw error;
      }
      await recordResponseAudit(request, user, {
        action: "response.deleted",
        targetId: response.id,
        metadata: {
          studyPeriodId: response.studyPeriodId,
          source: response.source,
        },
      });
      return { success: true };
    } catch (error) {
      request.log.error(
        { err: error, responseId },
        "Failed to delete response",
      );
      return reply.code(502).send({
        success: false,
        message:
          "The response could not be fully deleted. It was retained for a safe retry.",
      });
    }
  });

  app.patch("/:responseId/import", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [
      ROLES.ADMIN,
      ROLES.COORDINATOR,
    ]);
    if (!user) return;

    const { responseId } = request.params as { responseId: string };
    try {
      const admin = createAdminClient();
      const response = await getActiveFormResponse(admin, responseId);
      if (!response || !canManageManualResponse(user, response)) {
        return reply
          .code(404)
          .send({ success: false, message: "Manual response not found." });
      }
      const body = request.body as {
        status?: unknown;
        uploadKeys?: unknown;
      } | null;
      if (body?.status !== "completed" && body?.status !== "failed") {
        return reply
          .code(400)
          .send({ success: false, message: "Invalid manual import status." });
      }

      if (body.status === "completed") {
        if (
          isCoordinator(user) &&
          !canAccessProgram(user, response.answers.program)
        ) {
          return reply.code(403).send({
            success: false,
            message: "The selected program is outside your assignments.",
          });
        }
        if (
          !Array.isArray(body.uploadKeys) ||
          body.uploadKeys.some(
            (uploadKey) =>
              typeof uploadKey !== "string" || !UUID_PATTERN.test(uploadKey),
          )
        ) {
          return reply.code(400).send({
            success: false,
            message: "Invalid manual import upload manifest.",
          });
        }
        const expectedUploadKeys = new Set(body.uploadKeys as string[]);
        const documents = await getReadyFormResponseDocuments(
          admin,
          responseId,
        );
        const persistedUploadKeys = new Set(
          documents.flatMap((document) =>
            document.uploadKey ? [document.uploadKey] : [],
          ),
        );
        if (
          [...expectedUploadKeys].some(
            (uploadKey) => !persistedUploadKeys.has(uploadKey),
          )
        ) {
          return reply.code(409).send({
            success: false,
            message: "One or more manual import documents are missing.",
          });
        }

        for (const document of documents) {
          if (
            document.uploadKey &&
            !expectedUploadKeys.has(document.uploadKey)
          ) {
            await deleteDriveFile(admin, document.googleDriveFileId);
            const { error } = await admin
              .from("form_response_documents")
              .delete()
              .eq("id", document.id);
            if (error) throw error;
          }
        }
      }

      const updated = await setManualImportStatus(
        admin,
        responseId,
        body.status,
      );
      if (!updated) {
        return reply
          .code(404)
          .send({ success: false, message: "Manual response not found." });
      }
      await recordResponseAudit(request, user, {
        action: "response.manual_import_status_changed",
        targetId: responseId,
        metadata: { status: body.status },
      });
      return { success: true };
    } catch (error) {
      request.log.error(
        { err: error, responseId },
        "Failed to update manual import status",
      );
      return reply.code(500).send({
        success: false,
        message: "Failed to update the manual import.",
      });
    }
  });

  app.post("/:responseId/organize", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [
      ROLES.ADMIN,
      ROLES.COORDINATOR,
    ]);
    if (!user) return;

    const { responseId } = request.params as { responseId: string };
    try {
      const admin = createAdminClient();
      const response = await getActiveFormResponse(admin, responseId);
      if (!response || !canManageResponse(user, response)) {
        return reply
          .code(404)
          .send({ success: false, message: "Response not found." });
      }
      await organizeResponseDriveFolder(admin, response);
      await recordResponseAudit(request, user, {
        action: "response.drive_organized",
        targetId: responseId,
        metadata: { studyPeriodId: response.studyPeriodId },
      });
      return { success: true };
    } catch (error) {
      request.log.error(
        { err: error, responseId },
        "Failed to organize response Drive folder",
      );
      return reply.code(502).send({
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Failed to organize the response folder.",
      });
    }
  });
};

export default adminResponsesRoutes;
