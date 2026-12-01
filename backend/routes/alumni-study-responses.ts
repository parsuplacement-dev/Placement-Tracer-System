import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { validateGraduateTracerSurvey } from "../../lib/forms/graduate-tracer-validation.ts";
import type { FormResponseStatus } from "../../types/forms.ts";
import { ROLES } from "../../types/roles.ts";
import { authorizeApiUser } from "../auth/authorization.ts";
import { createAdminClient } from "../auth/session.ts";
import {
  claimFormResponseDeletion,
  deleteFormResponse,
  getActiveFormResponseForUser,
  getFormResponseDeletionStatus,
  getFormResponseForUserDeletion,
  markFormResponseDeletionFailed,
  saveAlumniFormResponse,
  StaleFormResponseError,
} from "../repositories/form-response-views.ts";
import { getStudyContext } from "../repositories/form-context.ts";
import {
  deleteResponseDriveData,
  organizeResponseDriveFolder,
} from "../google-drive/response-lifecycle.ts";

function isAnswersObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isResponseStatus(value: unknown): value is FormResponseStatus {
  return value === "draft" || value === "submitted";
}

async function getStudyResponse(request: FastifyRequest, reply: FastifyReply) {
  const user = await authorizeApiUser(request, reply, [ROLES.ALUMNI]);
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
    const response = await getActiveFormResponseForUser(
      admin,
      studyId,
      user.id,
    );
    return {
      success: true,
      data: {
        ...context,
        response,
        readOnly: context.study.status !== "open",
      },
    };
  } catch (error) {
    request.log.error({ err: error }, "Failed to load study response");
    return reply.code(500).send({
      success: false,
      message: "Failed to load the study response.",
    });
  }
}

async function saveStudyResponse(request: FastifyRequest, reply: FastifyReply) {
  const { studyId } = request.params as { studyId: string };
  const user = await authorizeApiUser(request, reply, [ROLES.ALUMNI]);
  if (!user) return;

  try {
    const admin = createAdminClient();
    const context = await getStudyContext(admin, studyId);
    if (!context) {
      return reply
        .code(404)
        .send({ success: false, message: "Study period not found." });
    }
    if (context.study.status !== "open") {
      return reply.code(423).send({
        success: false,
        message: "This study is closed and responses are read-only.",
      });
    }

    const body = request.body as {
      answers?: unknown;
      status?: unknown;
      expectedUpdatedAt?: unknown;
    } | null;
    if (!isAnswersObject(body?.answers) || !isResponseStatus(body?.status)) {
      return reply.code(400).send({
        success: false,
        message: "A valid answers object and response status are required.",
      });
    }
    const rawExpectedUpdatedAt = body.expectedUpdatedAt;
    if (
      rawExpectedUpdatedAt !== undefined &&
      typeof rawExpectedUpdatedAt !== "string"
    ) {
      return reply
        .code(400)
        .send({ success: false, message: "The response version is invalid." });
    }
    const expectedUpdatedAt =
      typeof rawExpectedUpdatedAt === "string"
        ? rawExpectedUpdatedAt
        : undefined;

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
    if (body.status === "submitted") {
      const validation = validateGraduateTracerSurvey(body.answers);
      if (!validation.valid) {
        return reply.code(400).send({
          success: false,
          message: "Please complete all required response fields.",
          errors: validation.errors,
        });
      }
    }

    const saved = await saveAlumniFormResponse(admin, {
      studyPeriodId: studyId,
      userId: user.id,
      status: body.status,
      answers: body.answers,
      expectedUpdatedAt,
    });
    if (saved.shouldOrganize) {
      void organizeResponseDriveFolder(admin, saved.response).catch((error) => {
        request.log.error(
          { err: error, responseId: saved.response.id },
          "Failed to organize the new tracer response",
        );
      });
    }
    return reply.send({ success: true, data: saved.response });
  } catch (error) {
    if (error instanceof StaleFormResponseError) {
      return reply.code(409).send({
        success: false,
        code: "STALE_RESPONSE",
        message:
          "This response was updated in another tab. Refresh it before saving again.",
      });
    }
    request.log.error({ err: error }, "Failed to save study response");
    return reply.code(500).send({
      success: false,
      message: "Failed to save the study response.",
    });
  }
}

async function deleteStudyResponse(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const user = await authorizeApiUser(request, reply, [ROLES.ALUMNI]);
  if (!user) return;

  const { studyId } = request.params as { studyId: string };
  const admin = createAdminClient();
  try {
    const context = await getStudyContext(admin, studyId);
    if (!context) {
      return reply
        .code(404)
        .send({ success: false, message: "Study period not found." });
    }
    if (context.study.status !== "open") {
      return reply.code(423).send({
        success: false,
        message: "Closed study responses cannot be deleted.",
      });
    }

    const existing = await getFormResponseForUserDeletion(
      admin,
      studyId,
      user.id,
    );
    if (!existing) return { success: true };

    let response =
      existing.deletionStatus === "deleting"
        ? existing
        : await claimFormResponseDeletion(admin, existing.id);
    for (let attempt = 0; !response && attempt < 20; attempt += 1) {
      const activeResponse = await getActiveFormResponseForUser(
        admin,
        studyId,
        user.id,
      );
      if (
        !activeResponse ||
        activeResponse.driveOrganizationStatus !== "organizing"
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      response = await claimFormResponseDeletion(admin, existing.id);
    }
    if (!response) {
      const deletionStatus = await getFormResponseDeletionStatus(
        admin,
        existing.id,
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
            { err: markError, responseId: response.id },
            "Failed to mark response deletion for retry",
          );
        },
      );
      throw error;
    }

    const { error: auditError } = await admin
      .from("security_audit_events")
      .insert({
        actor_user_id: user.id,
        actor_name: user.name,
        actor_email: user.email,
        action: "response.deleted",
        target_type: "form_response",
        target_id: response.id,
        metadata: { studyPeriodId: studyId, source: response.source },
      });
    if (auditError) {
      request.log.error(
        { err: auditError, responseId: response.id },
        "Failed to record response deletion audit event",
      );
    }
    return { success: true };
  } catch (error) {
    request.log.error(
      { err: error, studyId },
      "Failed to delete study response",
    );
    return reply.code(502).send({
      success: false,
      message:
        "The response could not be fully deleted. It was retained for a safe retry.",
    });
  }
}

const alumniStudyResponsesRoutes: FastifyPluginAsync = async (app) => {
  for (const suffix of ["response", "responses"]) {
    app.get(`/:studyId/${suffix}`, getStudyResponse);
    app.put(`/:studyId/${suffix}`, saveStudyResponse);
    app.delete(`/:studyId/${suffix}`, deleteStudyResponse);
  }
};

export default alumniStudyResponsesRoutes;
