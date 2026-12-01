import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import {
  canAccessProgram,
  getAllowedProgramValues,
  isCoordinator,
} from "../../lib/auth/roles.ts";
import { ROLES } from "../../types/roles.ts";
import { authorizeApiUser } from "../auth/authorization.ts";
import { createAdminClient, type ApiAuthUser } from "../auth/session.ts";
import {
  createManualFormResponse,
  ManualImportConflictError,
} from "../repositories/form-response-views.ts";
import { getStudyContext } from "../repositories/form-context.ts";
import { organizeResponseDriveFolder } from "../google-drive/response-lifecycle.ts";
import {
  deleteStudyDriveFolder,
  moveStudyDriveFolderToAdminFiles,
} from "../google-drive-study-cleanup.ts";

const academicYearPattern = /^(\d{4})-(\d{4})$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validAcademicYear(value: string) {
  const match = academicYearPattern.exec(value);
  return Boolean(match && Number(match[2]) === Number(match[1]) + 1);
}

async function loadStudyContext(studyId: string) {
  const { data, error } = await createAdminClient()
    .from("study_contexts")
    .select(
      "id, academic_year, title, opens_at, closes_at, archived_at, status",
    )
    .eq("id", studyId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function recordStudyAudit(
  request: FastifyRequest,
  user: ApiAuthUser,
  event: {
    action: string;
    targetId: string;
    metadata: Record<string, unknown>;
  },
) {
  try {
    const { error } = await createAdminClient()
      .from("security_audit_events")
      .insert({
        actor_user_id: user.id,
        actor_name: user.name,
        actor_email: user.email,
        action: event.action,
        target_type: "study_period",
        target_id: event.targetId,
        metadata: event.metadata,
      });
    if (error) throw error;
  } catch (error) {
    request.log.error(
      { err: error, action: event.action },
      "Failed to record study audit event",
    );
  }
}

const adminStudiesRoutes: FastifyPluginAsync = async (app) => {
  app.get("/", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [
      ROLES.ADMIN,
      ROLES.COORDINATOR,
    ]);
    if (!user) return;

    try {
      const admin = createAdminClient();
      const [studyResult, versionsResult] = await Promise.all([
        admin
          .from("study_period_summaries")
          .select("*")
          .order("academic_year", { ascending: false }),
        admin
          .from("form_versions")
          .select("id, form_id, version, form_definitions!inner(slug, title)")
          .not("published_at", "is", null)
          .order("version", { ascending: false }),
      ]);
      if (studyResult.error) throw studyResult.error;
      if (versionsResult.error) throw versionsResult.error;

      const allowedProgramValues = getAllowedProgramValues(user);
      const studies = (studyResult.data ?? []).map((row) => ({
        id: row.id,
        formId: row.form_id,
        formVersionId: row.form_version_id,
        academicYear: row.academic_year,
        title: row.title,
        opensAt: row.opens_at,
        closesAt: row.closes_at,
        archivedAt: row.archived_at,
        status: row.status,
        responseCount: allowedProgramValues ? 0 : Number(row.response_count),
        submittedResponseCount: allowedProgramValues
          ? 0
          : Number(row.submitted_response_count),
      }));
      const formVersions = (versionsResult.data ?? []).map((row) => {
        const definition = row.form_definitions as unknown as {
          slug: string;
          title: string;
        };
        return {
          id: row.id,
          formId: row.form_id,
          slug: definition.slug,
          title: definition.title,
          version: row.version,
        };
      });

      reply.header("cache-control", "no-store, max-age=0");
      return {
        success: true,
        data: { studies, formVersions, allowedProgramValues },
      };
    } catch (error) {
      request.log.error({ err: error }, "Failed to list study periods");
      return reply
        .code(500)
        .send({ success: false, message: "Failed to load study periods." });
    }
  });

  app.post("/", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
    if (!user) return;

    const body = request.body as Record<string, unknown> | null;
    const formVersionId =
      typeof body?.formVersionId === "string" ? body.formVersionId : "";
    const academicYear =
      typeof body?.academicYear === "string" ? body.academicYear.trim() : "";
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    if (!formVersionId || !validAcademicYear(academicYear) || !title) {
      return reply.code(400).send({
        success: false,
        message: "Enter a valid form, academic year, and title.",
      });
    }

    try {
      const admin = createAdminClient();
      const { data: version, error: versionError } = await admin
        .from("form_versions")
        .select("form_id")
        .eq("id", formVersionId)
        .not("published_at", "is", null)
        .single();
      if (versionError || !version) {
        return reply.code(400).send({
          success: false,
          message: "Published form version not found.",
        });
      }
      const { data, error } = await admin
        .from("study_periods")
        .insert({
          form_id: version.form_id,
          form_version_id: formVersionId,
          academic_year: academicYear,
          title,
          opens_at: new Date().toISOString(),
          closes_at: "9999-12-31T23:59:59.999Z",
          lifecycle_status: "closed",
        })
        .select()
        .single();
      if (error) throw error;
      await recordStudyAudit(request, user, {
        action: "study.created",
        targetId: data.id,
        metadata: { academicYear, title },
      });
      return reply.code(201).send({ success: true, data });
    } catch (error) {
      request.log.error({ err: error }, "Failed to create study period");
      return reply.code(500).send({
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Failed to create study period.",
      });
    }
  });

  app.post("/:studyId/responses/manual", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [
      ROLES.ADMIN,
      ROLES.COORDINATOR,
    ]);
    if (!user) return;

    const { studyId } = request.params as { studyId: string };
    try {
      const admin = createAdminClient();
      const context = await getStudyContext(admin, studyId);
      if (!context) {
        return reply
          .code(404)
          .send({ success: false, message: "Study period not found." });
      }

      const body = request.body as Record<string, unknown> | null;
      const respondentName =
        typeof body?.respondentName === "string"
          ? body.respondentName.trim()
          : "";
      const respondentEmail =
        typeof body?.respondentEmail === "string"
          ? body.respondentEmail.trim()
          : undefined;
      const importToken =
        typeof body?.importToken === "string" ? body.importToken : "";
      const mode = body?.mode === "draft" ? "draft" : "submitted";

      if (!UUID_PATTERN.test(importToken)) {
        return reply.code(400).send({
          success: false,
          message: "A valid manual import token is required.",
        });
      }
      if (context.study.status !== "open" && mode === "submitted") {
        return reply.code(423).send({
          success: false,
          message: "Open the study before adding manual responses.",
        });
      }
      if (!isObject(body?.answers)) {
        return reply.code(400).send({
          success: false,
          message: "Answers must be a valid object.",
        });
      }

      const selectedProgram = body.answers.program;
      if (
        isCoordinator(user) &&
        ((typeof selectedProgram === "string" && selectedProgram) ||
          mode === "submitted") &&
        !canAccessProgram(user, selectedProgram)
      ) {
        return reply.code(403).send({
          success: false,
          message: "The selected program is outside your assignments.",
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
      if (respondentName.length > 300 || (respondentEmail?.length ?? 0) > 254) {
        return reply.code(400).send({
          success: false,
          message: "Manual response identity is too long.",
        });
      }

      const saved = await createManualFormResponse(admin, {
        studyPeriodId: studyId,
        enteredByUserId: user.id,
        respondentName: respondentName || undefined,
        respondentEmail,
        answers: body.answers,
        importToken,
        status: mode,
      });
      const { error: auditError } = await admin
        .from("security_audit_events")
        .insert({
          actor_user_id: user.id,
          actor_name: user.name,
          actor_email: user.email,
          action: "response.manual_created",
          target_type: "form_response",
          target_id: saved.response.id,
          metadata: { studyPeriodId: studyId, status: mode },
        });
      if (auditError) {
        request.log.error(
          { err: auditError, responseId: saved.response.id },
          "Failed to record manual response audit event",
        );
      }

      if (mode === "submitted") {
        void organizeResponseDriveFolder(admin, saved.response).catch(
          (error) => {
            request.log.error(
              { err: error, responseId: saved.response.id },
              "Failed to organize the manual response",
            );
          },
        );
      }
      return reply.code(201).send({
        success: true,
        data: { ...saved.response, importToken: saved.importToken },
      });
    } catch (error) {
      if (error instanceof ManualImportConflictError) {
        return reply.code(409).send({
          success: false,
          message:
            "This manual import session is no longer available. Start a new response.",
        });
      }
      request.log.error(
        { err: error, studyId },
        "Failed to create manual response",
      );
      return reply.code(500).send({
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Failed to create manual response.",
      });
    }
  });

  app.patch("/:studyId", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
    if (!user) return;

    const { studyId } = request.params as { studyId: string };
    try {
      const context = await loadStudyContext(studyId);
      if (!context) {
        return reply.code(404).send({
          success: false,
          message: "Study period not found.",
        });
      }
      if (context.status === "closed" || context.status === "archived") {
        return reply.code(423).send({
          success: false,
          message: "Closed or archived study periods cannot be rescheduled.",
        });
      }

      const body = request.body as Record<string, unknown> | null;
      const title = typeof body?.title === "string" ? body.title.trim() : "";
      const opensAt = typeof body?.opensAt === "string" ? body.opensAt : "";
      const closesAt = typeof body?.closesAt === "string" ? body.closesAt : "";
      const openingTime = new Date(opensAt).getTime();
      const closingTime = new Date(closesAt).getTime();
      if (
        !title ||
        !Number.isFinite(openingTime) ||
        !Number.isFinite(closingTime) ||
        closingTime <= openingTime
      ) {
        return reply.code(400).send({
          success: false,
          message: "Enter a valid title and schedule.",
        });
      }
      if (
        context.status === "open" &&
        new Date(context.opens_at).getTime() !== openingTime
      ) {
        return reply.code(409).send({
          success: false,
          message: "The opening time cannot change after a study has opened.",
        });
      }

      const opensAtIso = new Date(openingTime).toISOString();
      const closesAtIso = new Date(closingTime).toISOString();
      const { data, error } = await createAdminClient()
        .from("study_periods")
        .update({ title, opens_at: opensAtIso, closes_at: closesAtIso })
        .eq("id", studyId)
        .select()
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        return reply.code(404).send({
          success: false,
          message: "Study period not found.",
        });
      }
      await recordStudyAudit(request, user, {
        action: "study.schedule_changed",
        targetId: studyId,
        metadata: {
          previousTitle: context.title,
          title: data.title,
          previousOpensAt: context.opens_at,
          opensAt: data.opens_at,
          previousClosesAt: context.closes_at,
          closesAt: data.closes_at,
        },
      });
      return { success: true, data };
    } catch (error) {
      request.log.error({ err: error }, "Failed to update study period");
      return reply.code(500).send({
        success: false,
        message: "Failed to update study period.",
      });
    }
  });

  app.patch("/:studyId/status", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
    if (!user) return;

    const { studyId } = request.params as { studyId: string };
    try {
      const context = await loadStudyContext(studyId);
      if (!context) {
        return reply.code(404).send({
          success: false,
          message: "Study period not found.",
        });
      }
      const body = request.body as { status?: unknown } | null;
      if (body?.status !== "open" && body?.status !== "closed") {
        return reply.code(400).send({
          success: false,
          message: "Choose open or closed status.",
        });
      }

      const { data, error } = await createAdminClient()
        .from("study_periods")
        .update({ lifecycle_status: body.status })
        .eq("id", studyId)
        .select("id, lifecycle_status")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        return reply.code(404).send({
          success: false,
          message: "Study period not found.",
        });
      }
      await recordStudyAudit(request, user, {
        action: "study.status_changed",
        targetId: studyId,
        metadata: { from: context.status, to: body.status },
      });
      reply.header("cache-control", "no-store, max-age=0");
      return { success: true, data };
    } catch (error) {
      request.log.error({ err: error }, "Failed to change study status");
      return reply.code(500).send({
        success: false,
        message: "Failed to change study status.",
      });
    }
  });

  app.post("/:studyId/archive", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
    if (!user) return;

    const { studyId } = request.params as { studyId: string };
    try {
      const context = await loadStudyContext(studyId);
      if (!context) {
        return reply.code(404).send({
          success: false,
          message: "Study period not found.",
        });
      }
      if (context.status !== "closed") {
        return reply.code(409).send({
          success: false,
          message: "Only closed study periods can be archived.",
        });
      }
      const { data, error } = await createAdminClient()
        .from("study_periods")
        .update({ archived_at: new Date().toISOString() })
        .eq("id", studyId)
        .select()
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        return reply.code(404).send({
          success: false,
          message: "Study period not found.",
        });
      }
      await recordStudyAudit(request, user, {
        action: "study.archived",
        targetId: studyId,
        metadata: { academicYear: context.academic_year },
      });
      return { success: true, data };
    } catch (error) {
      request.log.error({ err: error }, "Failed to archive study period");
      return reply.code(500).send({
        success: false,
        message: "Failed to archive study period.",
      });
    }
  });

  app.delete("/:studyId", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
    if (!user) return;

    const { studyId } = request.params as { studyId: string };
    try {
      const context = await loadStudyContext(studyId);
      if (!context) {
        return reply.code(404).send({
          success: false,
          message: "Study period not found.",
        });
      }

      const body = request.body as { moveFilesToAdmin?: unknown } | null;
      const moveFilesToAdmin = body?.moveFilesToAdmin === true;
      const filesMoved = moveFilesToAdmin
        ? await moveStudyDriveFolderToAdminFiles(studyId)
        : false;
      const { data, error } = await createAdminClient().rpc(
        "delete_study_period",
        { target_study_period_id: studyId },
      );
      if (error) throw error;
      if (data === null) {
        return reply.code(404).send({
          success: false,
          message: "Study period not found.",
        });
      }

      const deletedResponseCount = Number(data);
      await recordStudyAudit(request, user, {
        action: "study.deleted",
        targetId: studyId,
        metadata: {
          academicYear: context.academic_year,
          deletedResponseCount,
          moveFilesToAdmin,
          filesMoved,
        },
      });

      if (!moveFilesToAdmin) {
        void deleteStudyDriveFolder(studyId).catch((error: unknown) => {
          request.log.error(
            { err: error, studyId },
            "Failed to delete the study Drive folder",
          );
        });
      }

      return {
        success: true,
        data: { deletedResponseCount, filesMoved },
      };
    } catch (error) {
      request.log.error({ err: error }, "Failed to delete study period");
      return reply.code(500).send({
        success: false,
        message: "Failed to delete study period.",
      });
    }
  });
};

export default adminStudiesRoutes;
