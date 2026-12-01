import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { canManageResponse } from "../../lib/auth/roles.ts";
import { getApiAuthUser } from "../auth/session.ts";
import {
  claimUploadFinalization,
  createUploadSession,
  deleteUploadSession,
  getUploadSession,
  getUploadSessionByKey,
  listExpiredUploadSessions,
  markUploadExpired,
  markUploadFailed,
  markUploadFinalized,
  releaseUploadFinalization,
} from "../repositories/direct-drive-upload-api.repository.ts";
import {
  createDocument,
  deleteDocument,
  getDocument,
  getDocumentByUploadKey,
  getReadyDocuments,
  getResponse,
  getResponseStudyContext,
  markDocumentReady,
  recordDocumentAudit,
} from "../repositories/response-document-api.repository.ts";
import {
  createResumableDriveUpload,
  deleteDriveFile,
  getDriveFileMetadata,
  getDriveFileSignature,
  getResponseDocumentFolder,
  getUploadStagingFolder,
  indexDriveFile,
  moveDriveFile,
  sanitizeDriveFilename,
} from "../google-drive/response-document-files.ts";
import {
  UploadValidationError,
  validateUploadMetadata,
  validateUploadSignature,
} from "../../lib/security/uploads.ts";
import { createAdminClient } from "../auth/session.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHUNK_SIZE = 2 * 1024 * 1024;

function canChangeDocuments(
  responseSource: string,
  studyStatus: string | undefined,
) {
  return responseSource === "admin_import" || studyStatus === "open";
}

function legacyUnavailable(reply: FastifyReply) {
  return reply.code(410).send({
    success: false,
    message:
      "This upload method is no longer available. Refresh the page and try again.",
  });
}

const formResponseDocumentsRoutes: FastifyPluginAsync = async (app) => {
  app.post("/:responseId/documents", async (_request, reply) => {
    return legacyUnavailable(reply);
  });

  app.delete("/:responseId/documents/:documentId", async (request, reply) => {
    try {
      const user = await getApiAuthUser(request, reply);
      if (!user) {
        return reply
          .code(401)
          .send({ success: false, message: "Unauthorized" });
      }
      const { responseId, documentId } = request.params as {
        responseId: string;
        documentId: string;
      };
      const admin = createAdminClient();
      const [response, document] = await Promise.all([
        getResponse(admin, responseId),
        getDocument(admin, documentId),
      ]);
      if (
        !response ||
        !document ||
        document.response_id !== responseId ||
        !canManageResponse(user, response)
      ) {
        return reply
          .code(404)
          .send({ success: false, message: "Document not found." });
      }

      const studyContext = await getResponseStudyContext(
        admin,
        response.studyPeriodId,
      );
      if (
        !studyContext ||
        !canChangeDocuments(response.source, studyContext.study.status)
      ) {
        return reply.code(423).send({
          success: false,
          message: "This study is closed and its documents are read-only.",
        });
      }

      await deleteDriveFile(admin, document.google_drive_file_id as string);
      await deleteDocument(admin, documentId);
      await recordDocumentAudit(admin, user, {
        action: "document.deleted",
        targetId: documentId,
        metadata: {
          responseId,
          documentType: document.document_type as string | null,
        },
      });
      return { success: true };
    } catch (error) {
      request.log.error({ err: error }, "Failed to delete response document");
      return reply
        .code(500)
        .send({ success: false, message: "Failed to delete document." });
    }
  });

  app.post("/:responseId/documents/upload-session", async (request, reply) => {
    try {
      const user = await getApiAuthUser(request, reply);
      if (!user) {
        return reply
          .code(401)
          .send({ success: false, message: "Unauthorized" });
      }
      const { responseId } = request.params as { responseId: string };
      const browserOrigin = request.headers.origin;
      const requestOrigin = request.headers.host
        ? new URL(request.url, `${request.protocol}://${request.headers.host}`)
            .origin
        : null;
      if (!browserOrigin || browserOrigin !== requestOrigin) {
        return reply.code(403).send({
          success: false,
          message: "The upload request origin is invalid.",
        });
      }

      const admin = createAdminClient();
      const response = await getResponse(admin, responseId);
      if (!response || !canManageResponse(user, response)) {
        return reply
          .code(404)
          .send({ success: false, message: "Response not found." });
      }
      const studyContext = await getResponseStudyContext(
        admin,
        response.studyPeriodId,
      );
      if (
        !studyContext ||
        !canChangeDocuments(response.source, studyContext.study.status)
      ) {
        return reply.code(423).send({
          success: false,
          message: "This study is closed and its documents are read-only.",
        });
      }

      const body = (request.body ?? {}) as Record<string, unknown>;
      const filename = typeof body.filename === "string" ? body.filename : "";
      const mimeType = typeof body.mimeType === "string" ? body.mimeType : "";
      const size = typeof body.size === "number" ? body.size : NaN;
      const documentType = body.documentType;
      const suppliedUploadKey =
        typeof body.uploadKey === "string" ? body.uploadKey : undefined;
      const uploadKey = suppliedUploadKey ?? crypto.randomUUID();
      if (documentType !== "employment" && documentType !== "awards") {
        return reply
          .code(400)
          .send({ success: false, message: "Invalid document type." });
      }
      if (!UUID_PATTERN.test(uploadKey)) {
        return reply
          .code(400)
          .send({ success: false, message: "Invalid document upload key." });
      }
      if (response.source === "admin_import" && !suppliedUploadKey) {
        return reply.code(400).send({
          success: false,
          message: "Manual import documents require an upload key.",
        });
      }
      validateUploadMetadata(filename, mimeType, size, "document");

      const existingDocument = await getDocumentByUploadKey(
        admin,
        responseId,
        uploadKey,
      );
      if (existingDocument) {
        return reply
          .code(200)
          .send({ success: true, document: existingDocument });
      }
      const existing = await getUploadSessionByKey(
        admin,
        responseId,
        uploadKey,
      );
      if (
        existing?.status === "initiated" &&
        existing.browserOrigin === browserOrigin &&
        new Date(existing.expiresAt) > new Date()
      ) {
        reply.header("cache-control", "no-store");
        return {
          success: true,
          data: {
            sessionId: existing.id,
            uploadUrl: existing.uploadUrl,
            chunkSize: CHUNK_SIZE,
          },
        };
      }
      if (
        existing &&
        (existing.browserOrigin === null ||
          ["failed", "expired"].includes(existing.status))
      ) {
        await deleteDriveFile(admin, existing.driveFileId).catch(
          () => undefined,
        );
        await deleteUploadSession(admin, existing.id);
      } else if (existing) {
        return reply.code(409).send({
          success: false,
          message:
            "This upload attempt has expired. Please select the file again.",
        });
      }

      const stagingFolder = await getUploadStagingFolder(admin);
      const sessionId = crypto.randomUUID();
      const googleSession = await createResumableDriveUpload({
        sessionId,
        filename,
        mimeType,
        size,
        folderId: stagingFolder.id,
        browserOrigin,
      });
      await createUploadSession(admin, {
        id: sessionId,
        responseId,
        actorUserId: user.id,
        documentType,
        uploadKey,
        filename,
        mimeType,
        size,
        driveFileId: googleSession.fileId,
        uploadUrl: googleSession.uploadUrl,
        browserOrigin,
        stagingFolderId: stagingFolder.id,
        expiresAt: googleSession.expiresAt,
      });

      reply.raw.once("finish", () => {
        void (async () => {
          const expired = await listExpiredUploadSessions(admin).catch(
            () => [],
          );
          await Promise.all(
            expired.map(async (item) => {
              await deleteDriveFile(admin, item.driveFileId).catch(
                () => undefined,
              );
              await markUploadExpired(admin, item.id).catch(() => undefined);
            }),
          );
        })();
      });
      reply.code(201).header("cache-control", "no-store");
      return {
        success: true,
        data: {
          sessionId,
          uploadUrl: googleSession.uploadUrl,
          chunkSize: CHUNK_SIZE,
        },
      };
    } catch (error) {
      request.log.error(
        { err: error },
        "Failed to create Drive upload session",
      );
      const invalid = error instanceof UploadValidationError;
      return reply.code(invalid ? 400 : 500).send({
        success: false,
        message: invalid
          ? error.message
          : "We couldn't start the document upload. Please try again.",
      });
    }
  });

  app.post(
    "/:responseId/documents/upload-session/:sessionId/finalize",
    async (request, reply) => {
      let claimedSessionId: string | null = null;
      let stagedDocumentId: string | null = null;
      let movedFile:
        | { fileId: string; fromFolderId: string; toFolderId: string }
        | undefined;
      try {
        const user = await getApiAuthUser(request, reply);
        if (!user) {
          return reply
            .code(401)
            .send({ success: false, message: "Unauthorized" });
        }
        const { responseId, sessionId } = request.params as {
          responseId: string;
          sessionId: string;
        };
        const admin = createAdminClient();
        const response = await getResponse(admin, responseId);
        if (!response || !canManageResponse(user, response)) {
          return reply
            .code(404)
            .send({ success: false, message: "Response not found." });
        }
        const studyContext = await getResponseStudyContext(
          admin,
          response.studyPeriodId,
        );
        if (
          !studyContext ||
          !canChangeDocuments(response.source, studyContext.study.status)
        ) {
          return reply.code(423).send({
            success: false,
            message: "This study is closed and its documents are read-only.",
          });
        }
        const session = await getUploadSession(admin, sessionId);
        if (
          !session ||
          session.responseId !== responseId ||
          session.actorUserId !== user.id
        ) {
          return reply
            .code(404)
            .send({ success: false, message: "Upload session not found." });
        }
        const existingDocument = await getDocumentByUploadKey(
          admin,
          responseId,
          session.uploadKey,
        );
        if (existingDocument) {
          return { success: true, document: existingDocument };
        }

        const claimed = await claimUploadFinalization(admin, sessionId);
        if (!claimed) {
          return reply.code(409).send({
            success: false,
            message:
              "The upload is still being verified or has expired. Please try again.",
          });
        }
        claimedSessionId = sessionId;

        const metadataResponse = await getDriveFileMetadata(
          claimed.driveFileId,
        );
        const metadata = metadataResponse.data;
        const validMetadata =
          metadata.id === claimed.driveFileId &&
          metadata.name === sanitizeDriveFilename(claimed.filename) &&
          metadata.mimeType === claimed.mimeType &&
          Number(metadata.size) === claimed.size &&
          metadata.parents?.includes(claimed.stagingFolderId) &&
          metadata.appProperties?.tracerUploadSession === claimed.id;
        if (!validMetadata) {
          throw new UploadValidationError(
            "The uploaded file could not be verified.",
          );
        }

        const media = await getDriveFileSignature(claimed.driveFileId);
        validateUploadSignature(
          claimed.filename,
          new Uint8Array(media.data as ArrayBuffer),
        );

        const documents = await getReadyDocuments(admin, responseId);
        const typeFolder = await getResponseDocumentFolder(admin, {
          response,
          documents,
          documentType: claimed.documentType,
        });
        const uploaded = {
          filename: metadata.name!,
          mimeType: metadata.mimeType!,
          size: Number(metadata.size),
          googleDriveFileId: claimed.driveFileId,
          googleDriveFolderId: typeFolder.id,
          webViewLink: metadata.webViewLink ?? undefined,
        };
        const staged = await createDocument(admin, {
          responseId,
          documentType: claimed.documentType,
          uploadKey: claimed.uploadKey,
          filename: uploaded.filename,
          mimeType: uploaded.mimeType,
          size: uploaded.size,
          googleDriveFileId: uploaded.googleDriveFileId,
          googleDriveFolderId: uploaded.googleDriveFolderId,
          webViewLink: uploaded.webViewLink,
        });
        stagedDocumentId = staged.id;
        await moveDriveFile(admin, {
          fileId: claimed.driveFileId,
          fromFolderId: claimed.stagingFolderId,
          toFolderId: typeFolder.id,
        });
        movedFile = {
          fileId: claimed.driveFileId,
          fromFolderId: claimed.stagingFolderId,
          toFolderId: typeFolder.id,
        };
        await indexDriveFile(admin, {
          id: claimed.driveFileId,
          parentId: typeFolder.id,
          name: uploaded.filename,
          mimeType: uploaded.mimeType,
          size: uploaded.size,
          modifiedTime: metadata.modifiedTime ?? null,
          webViewLink: metadata.webViewLink ?? null,
        });
        const document = await markDocumentReady(admin, staged.id);
        await markUploadFinalized(admin, sessionId, document.id);
        claimedSessionId = null;
        await recordDocumentAudit(admin, user, {
          action: "document.uploaded",
          targetId: document.id,
          metadata: {
            responseId,
            documentType: claimed.documentType,
            size: claimed.size,
          },
        });
        return reply.code(201).send({ success: true, document });
      } catch (error) {
        request.log.error({ err: error }, "Failed to finalize Drive upload");
        const admin =
          claimedSessionId || stagedDocumentId ? createAdminClient() : null;
        if (claimedSessionId && admin) {
          const session = await getUploadSession(admin, claimedSessionId).catch(
            () => null,
          );
          const completed = session
            ? await getDocumentByUploadKey(
                admin,
                session.responseId,
                session.uploadKey,
              ).catch(() => null)
            : null;
          if (completed) {
            await markUploadFinalized(
              admin,
              claimedSessionId,
              completed.id,
            ).catch(() => undefined);
            return { success: true, document: completed };
          }
        }
        if (
          admin &&
          error instanceof UploadValidationError &&
          claimedSessionId
        ) {
          const session = await getUploadSession(admin, claimedSessionId).catch(
            () => null,
          );
          if (session) {
            await deleteDriveFile(admin, session.driveFileId).catch(
              () => undefined,
            );
          }
          await markUploadFailed(admin, claimedSessionId).catch(
            () => undefined,
          );
        } else if (admin && claimedSessionId) {
          if (movedFile) {
            await moveDriveFile(admin, {
              fileId: movedFile.fileId,
              fromFolderId: movedFile.toFolderId,
              toFolderId: movedFile.fromFolderId,
            }).catch(() => undefined);
          }
          await releaseUploadFinalization(admin, claimedSessionId).catch(
            () => undefined,
          );
        }
        if (admin && stagedDocumentId) {
          await deleteDocument(admin, stagedDocumentId).catch(() => undefined);
        }
        const invalid = error instanceof UploadValidationError;
        return reply.code(invalid ? 400 : 500).send({
          success: false,
          message: invalid
            ? error.message
            : "The upload reached Google Drive, but we couldn't finish verifying it. Please retry.",
        });
      }
    },
  );
};

export default formResponseDocumentsRoutes;
