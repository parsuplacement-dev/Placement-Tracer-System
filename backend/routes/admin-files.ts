import { File } from "node:buffer";
import { Readable } from "node:stream";
import type { FastifyPluginAsync } from "fastify";
import { authorizeApiUser } from "../auth/authorization.ts";
import { ROLES } from "../../types/roles.ts";
import {
  listIndexedFolder,
  searchIndexedDriveFolder,
  getDriveRootId,
  DRIVE_FOLDER_MIME_TYPE,
  getDriveFileContent,
} from "../../lib/google-drive/browser.ts";
import {
  ensureGoogleDriveIndex,
  syncGoogleDriveIndex,
} from "../../lib/google-drive/sync-index.ts";
import {
  getAdminFilesHierarchyKey,
  getOrCreateAdminFilesRoot,
  initializeAdminDriveHierarchy,
  initializeStudyDriveHierarchy,
} from "../../lib/google-drive/initialize-hierarchy.ts";
import { getRegisteredDriveFolder } from "../../lib/repositories/google-drive-folders.repository.ts";
import {
  deleteIndexedDriveItems,
  getIndexedDriveItem,
  isIndexedDriveDescendant,
  listIndexedDriveDescendantIds,
  listIndexedFolderOptions,
  requireIndexedDriveBrowserItem,
  updateIndexedDriveItem,
  upsertDriveIndexItems,
} from "../../lib/repositories/google-drive-items.repository.ts";
import { drive } from "../../lib/google-drive/client.ts";
import { requireAdminDirectoryItem } from "../../lib/google-drive/admin-files.ts";
import { uploadFileToDrive } from "../../lib/google-drive/files.ts";
import { UploadValidationError } from "../../lib/security/uploads.ts";
import {
  deleteRegisteredDriveFoldersByIds,
  updateRegisteredDriveFolderById,
} from "../../lib/repositories/google-drive-folders.repository.ts";
import { recordAdminAuditEventSafely } from "../repositories/admin-audit.ts";
import { listStudyDriveContexts } from "../../lib/repositories/study-admin.repository.ts";
import { getFormResponseForDriveFile } from "../../lib/repositories/form-responses.repository.ts";
import { canManageResponse, isAdmin } from "../../lib/auth/roles.ts";

const multipartBodyLimit = 11 * 1024 * 1024;
const adminFilesRoutes: FastifyPluginAsync = async (app) => {
  app.addContentTypeParser(
    "multipart/form-data",
    { parseAs: "buffer", bodyLimit: multipartBodyLimit },
    (request, body, done) => {
      try {
        const contentType = request.headers["content-type"] ?? "";
        const boundary =
          /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType)?.[1] ??
          /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType)?.[2]?.trim();
        if (!boundary) throw new Error("Missing multipart boundary.");
        if (!Buffer.isBuffer(body)) {
          throw new Error("Expected a multipart request body.");
        }
        done(null, parseMultipartBody(body, boundary));
      } catch (error) {
        done(error as Error);
      }
    },
  );

  app.get("/", async (request, reply) => {
    try {
      const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
      if (!admin) return;
      await ensureGoogleDriveIndex();
      const params = new URL(request.url, "http://localhost").searchParams;
      const search = params.get("search")?.trim() ?? "";
      const folderId = params.get("folder") || undefined;
      const rawSort = params.get("sort") ?? "name";
      const rawDirection = params.get("direction") ?? "asc";
      const sortFields = new Set(["name", "size", "type", "modified"]);
      if (!sortFields.has(rawSort)) {
        return reply
          .code(400)
          .send({ success: false, message: "Invalid sort field." });
      }
      if (rawDirection !== "asc" && rawDirection !== "desc") {
        return reply
          .code(400)
          .send({ success: false, message: "Invalid sort direction." });
      }
      const sort = rawSort as "name" | "size" | "type" | "modified";
      const direction = rawDirection as "asc" | "desc";
      if (search) {
        const items = await searchIndexedDriveFolder({
          folderId,
          query: search,
          sort,
          direction,
        });
        return { success: true, data: { items, search } };
      }

      const data = await listIndexedFolder({
        folderId,
        pageToken: params.get("pageToken") || undefined,
        sort,
        direction,
      });
      const adminRoot = await getRegisteredDriveFolder(
        getAdminFilesHierarchyKey(getDriveRootId()),
      );
      const uploadAllowed = adminRoot
        ? await isIndexedDriveDescendant(
            data.folderId,
            adminRoot.googleDriveFolderId,
          )
        : false;
      return { success: true, data: { ...data, uploadAllowed } };
    } catch (error) {
      request.log.error({ err: error }, "Failed to browse Google Drive");
      return reply.code(500).send({
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Failed to browse Google Drive.",
      });
    }
  });

  app.post("/sync", async (request, reply) => {
    try {
      const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
      if (!admin) return;

      const sync = await syncGoogleDriveIndex();
      if (!sync.busy) {
        await recordAdminAuditEventSafely(admin, {
          action: "file.index_synced",
          targetType: "drive_index",
          targetId: getDriveRootId(),
          metadata: {
            mode: sync.mode,
            changesApplied: sync.changesApplied,
            itemsIndexed: sync.itemsIndexed,
            itemsRemoved: sync.itemsRemoved,
          },
        });
      }
      return { success: true, data: sync };
    } catch (error) {
      request.log.error(
        { err: error },
        "Failed to sync the Google Drive index",
      );
      return reply.code(502).send({
        success: false,
        message: "Failed to synchronize Google Drive contents.",
      });
    }
  });

  app.post("/folder", async (request, reply) => {
    try {
      const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
      if (!admin) return;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const parentId = typeof body.parentId === "string" ? body.parentId : "";
      const name = sanitizeFolderName(
        typeof body.name === "string" ? body.name : "",
      );
      if (!parentId || !name) {
        return reply
          .code(400)
          .send({ success: false, message: "Enter a valid folder name." });
      }
      const { item: parent, rootId } =
        await requireAdminDirectoryItem(parentId);
      if (!parent.isFolder) {
        return reply
          .code(400)
          .send({ success: false, message: "Choose a valid parent folder." });
      }
      const response = await drive.files.create({
        requestBody: {
          name,
          mimeType: DRIVE_FOLDER_MIME_TYPE,
          parents: [parentId],
        },
        fields: "id,name,mimeType,modifiedTime,webViewLink",
      });
      if (!response.data.id) {
        throw new Error("Google Drive did not return a folder ID.");
      }
      await upsertDriveIndexItems([
        {
          id: response.data.id,
          rootId,
          parentId,
          name: response.data.name ?? name,
          mimeType: DRIVE_FOLDER_MIME_TYPE,
          isFolder: true,
          size: null,
          modifiedTime: response.data.modifiedTime ?? null,
          webViewLink: response.data.webViewLink ?? null,
          syncedAt: new Date().toISOString(),
        },
      ]);
      await recordAdminAuditEventSafely(admin, {
        action: "file.folder_created",
        targetType: "admin_folder",
        targetId: response.data.id,
        metadata: { parentId },
      });
      return reply.code(201).send({ success: true });
    } catch (error) {
      request.log.error(
        { err: error },
        "Failed to create an Admin Files folder",
      );
      return reply
        .code(500)
        .send({ success: false, message: "Failed to create folder." });
    }
  });

  app.get("/folders", async (request, reply) => {
    try {
      const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
      if (!admin) return;
      const params = new URL(request.url, "http://localhost").searchParams;
      const excludeId = params.get("exclude") || undefined;
      const referenceId = excludeId ?? params.get("current");
      if (!referenceId) {
        return reply
          .code(400)
          .send({ success: false, message: "A current item is required." });
      }
      const { rootId, adminRootId } =
        await requireAdminDirectoryItem(referenceId);
      const folders = await listIndexedFolderOptions({
        rootId,
        ancestorId: adminRootId,
        excludeSubtreeId: excludeId,
      });
      return { success: true, data: { folders, adminRootId } };
    } catch (error) {
      request.log.error({ err: error }, "Failed to list Admin Files folders");
      return reply
        .code(500)
        .send({ success: false, message: "Failed to list folders." });
    }
  });

  app.post("/generate", async (request, reply) => {
    try {
      const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
      if (!admin) return;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const academicYear =
        typeof body.academicYear === "string" ? body.academicYear.trim() : "";
      const match = /^(\d{4})-(\d{4})$/.exec(academicYear);
      if (!match || Number(match[2]) !== Number(match[1]) + 1) {
        return reply.code(400).send({
          success: false,
          message: "Enter an academic year such as 2026-2027.",
        });
      }
      const generated = await initializeAdminDriveHierarchy(academicYear);
      const sync = await syncGoogleDriveIndex();
      await recordAdminAuditEventSafely(admin, {
        action: "file.hierarchy_generated",
        targetType: "drive_hierarchy",
        targetId: academicYear,
        metadata: { academicYear },
      });
      return { success: true, data: { generated, sync } };
    } catch (error) {
      request.log.error(
        { err: error },
        "Failed to generate Admin Files folders",
      );
      return reply
        .code(500)
        .send({ success: false, message: "Failed to generate folders." });
    }
  });

  app.post("/initialize", async (request, reply) => {
    try {
      const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
      if (!admin) return;
      const studies = await listStudyDriveContexts();
      let foldersPrepared = 0;
      for (const study of studies) {
        const result = await initializeStudyDriveHierarchy(study);
        foldersPrepared += result.campuses + result.colleges + result.programs;
      }
      const sync = await syncGoogleDriveIndex();
      await recordAdminAuditEventSafely(admin, {
        action: "file.hierarchy_initialized",
        targetType: "drive_hierarchy",
        metadata: { studies: studies.length, foldersPrepared },
      });
      return {
        success: true,
        data: { studies: studies.length, foldersPrepared, sync },
      };
    } catch (error) {
      request.log.error(
        { err: error },
        "Failed to initialize Google Drive folders",
      );
      return reply.code(500).send({
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Failed to prepare the Drive folder structure.",
      });
    }
  });

  app.post("/upload", async (request, reply) => {
    try {
      const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
      if (!admin) return;
      const formData = request.body as Record<string, unknown>;
      const file = formData?.file;
      const folderId = formData?.folderId;
      if (
        !(file instanceof File) ||
        typeof folderId !== "string" ||
        !folderId
      ) {
        return reply.code(400).send({
          success: false,
          message: "Choose a file and an Admin Files folder.",
        });
      }
      const rootId = getDriveRootId();
      const adminRoot =
        (await getRegisteredDriveFolder(getAdminFilesHierarchyKey(rootId))) ??
        (await getOrCreateAdminFilesRoot());
      const adminRootId =
        "googleDriveFolderId" in adminRoot
          ? adminRoot.googleDriveFolderId
          : adminRoot.id;
      const [target, isInsideAdminFiles] = await Promise.all([
        requireIndexedDriveBrowserItem(folderId, rootId),
        isIndexedDriveDescendant(folderId, adminRootId),
      ]);
      if (!target.isFolder || !isInsideAdminFiles) {
        return reply.code(403).send({
          success: false,
          message:
            "Manual uploads are only allowed inside the Admin Files directory.",
        });
      }
      const uploaded = await uploadFileToDrive(file, folderId, "admin");
      await recordAdminAuditEventSafely(admin, {
        action: "file.uploaded",
        targetType: "admin_file",
        targetId: uploaded.googleDriveFileId,
        metadata: { folderId, size: uploaded.size },
      });
      return reply.code(201).send({ success: true, data: uploaded });
    } catch (error) {
      request.log.error({ err: error }, "Failed to upload an admin Drive file");
      const invalidUpload = error instanceof UploadValidationError;
      return reply.code(invalidUpload ? 400 : 500).send({
        success: false,
        message: invalidUpload ? error.message : "Failed to upload the file.",
      });
    }
  });

  app.patch("/:fileId", async (request, reply) => {
    try {
      const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
      if (!admin) return;
      const { fileId } = request.params as { fileId: string };
      const body = (request.body ?? {}) as Record<string, unknown>;
      const { item, rootId } = await requireAdminDirectoryItem(fileId);
      if (body.action === "rename") {
        const name = sanitizeFolderName(
          typeof body.name === "string" ? body.name : "",
        );
        if (!name) {
          return reply.code(400).send({
            success: false,
            message: "Enter a valid file or folder name.",
          });
        }
        const response = await drive.files.update({
          fileId,
          requestBody: { name },
          fields: "id,name,modifiedTime",
        });
        await updateIndexedDriveItem({
          fileId,
          name: response.data.name ?? name,
          modifiedTime: response.data.modifiedTime ?? new Date().toISOString(),
        });
        if (item.isFolder) {
          await updateRegisteredDriveFolderById({
            googleDriveFolderId: fileId,
            name: response.data.name ?? name,
          });
        }
        await recordAdminAuditEventSafely(admin, {
          action: "file.renamed",
          targetType: item.isFolder ? "admin_folder" : "admin_file",
          targetId: fileId,
        });
        return { success: true };
      }

      if (body.action === "move") {
        const destinationId =
          typeof body.destinationId === "string" ? body.destinationId : "";
        if (!destinationId || destinationId === fileId) {
          return reply.code(400).send({
            success: false,
            message: "Choose a valid destination folder.",
          });
        }
        const [{ item: destination }, source] = await Promise.all([
          requireAdminDirectoryItem(destinationId),
          getIndexedDriveItem(fileId),
        ]);
        if (!destination.isFolder || !source?.parent_google_drive_folder_id) {
          return reply.code(400).send({
            success: false,
            message: "Choose a valid destination folder.",
          });
        }
        if (source.parent_google_drive_folder_id === destinationId) {
          return reply.code(400).send({
            success: false,
            message: "The item is already in that folder.",
          });
        }
        if (
          item.isFolder &&
          (await isIndexedDriveDescendant(destinationId, fileId))
        ) {
          return reply.code(400).send({
            success: false,
            message: "A folder cannot be moved into itself.",
          });
        }
        await drive.files.update({
          fileId,
          addParents: destinationId,
          removeParents: source.parent_google_drive_folder_id,
          fields: "id,parents,modifiedTime",
        });
        await updateIndexedDriveItem({
          fileId,
          parentId: destinationId,
          modifiedTime: new Date().toISOString(),
        });
        if (item.isFolder) {
          await updateRegisteredDriveFolderById({
            googleDriveFolderId: fileId,
            parentGoogleDriveFolderId: destinationId,
          });
        }
        await recordAdminAuditEventSafely(admin, {
          action: "file.moved",
          targetType: item.isFolder ? "admin_folder" : "admin_file",
          targetId: fileId,
          metadata: { destinationId },
        });
        return { success: true, data: { rootId } };
      }
      return reply
        .code(400)
        .send({ success: false, message: "Unsupported file operation." });
    } catch (error) {
      request.log.error({ err: error }, "Failed to update an Admin Files item");
      return reply
        .code(500)
        .send({ success: false, message: "Failed to update the item." });
    }
  });

  app.delete("/:fileId", async (request, reply) => {
    try {
      const admin = await authorizeApiUser(request, reply, [ROLES.ADMIN]);
      if (!admin) return;
      const { fileId } = request.params as { fileId: string };
      const { adminRootId, item } = await requireAdminDirectoryItem(fileId);
      if (fileId === adminRootId) {
        return reply.code(400).send({
          success: false,
          message: "The Admin Files root cannot be deleted.",
        });
      }
      const descendantIds = await listIndexedDriveDescendantIds(fileId);
      await drive.files.delete({ fileId });
      await Promise.all([
        deleteIndexedDriveItems(descendantIds),
        deleteRegisteredDriveFoldersByIds(descendantIds),
      ]);
      await recordAdminAuditEventSafely(admin, {
        action: "file.deleted",
        targetType: item.isFolder ? "admin_folder" : "admin_file",
        targetId: fileId,
        metadata: { deletedItemCount: descendantIds.length },
      });
      return { success: true };
    } catch (error) {
      request.log.error({ err: error }, "Failed to delete an Admin Files item");
      return reply
        .code(500)
        .send({ success: false, message: "Failed to delete the item." });
    }
  });

  app.get("/:fileId/content", async (request, reply) => {
    try {
      const staff = await authorizeApiUser(request, reply, [
        ROLES.ADMIN,
        ROLES.COORDINATOR,
      ]);
      if (!staff) return;
      const { fileId } = request.params as { fileId: string };
      if (!isAdmin(staff)) {
        const response = await getFormResponseForDriveFile(fileId);
        if (!response || !canManageResponse(staff, response)) {
          return reply.code(404).send({
            success: false,
            message: "File not found.",
          });
        }
      }
      const content = await getDriveFileContent(fileId, request.headers.range);
      reply
        .code(content.contentRange ? 206 : 200)
        .header("content-type", content.contentType)
        .header(
          "content-disposition",
          `inline; filename="${safeFilename(content.item.name ?? "file")}"`,
        )
        .header("cache-control", "private, no-store")
        .header("x-content-type-options", "nosniff")
        .header(
          "content-security-policy",
          "default-src 'none'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'",
        )
        .header("x-frame-options", "SAMEORIGIN")
        .header("cross-origin-resource-policy", "same-origin");
      if (content.contentLength) {
        reply.header("content-length", String(content.contentLength));
      }
      if (content.contentRange) {
        reply
          .header("content-range", String(content.contentRange))
          .header("accept-ranges", "bytes");
      }
      return reply.send(Readable.from(webStreamChunks(content.body)));
    } catch (error) {
      request.log.error({ err: error }, "Failed to retrieve Google Drive file");
      return reply.code(500).send({
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Failed to retrieve the Drive file.",
      });
    }
  });
};

function parseMultipartBody(body: Buffer, boundary: string) {
  const result: Record<string, unknown> = {};
  const delimiter = Buffer.from(`--${boundary}`);
  let cursor = 0;
  while (cursor < body.length) {
    const start = body.indexOf(delimiter, cursor);
    if (start < 0) break;
    cursor = start + delimiter.length;
    if (body.subarray(cursor, cursor + 2).toString() === "--") break;
    if (body.subarray(cursor, cursor + 2).toString() === "\r\n") cursor += 2;
    const headerEnd = body.indexOf(Buffer.from("\r\n\r\n"), cursor);
    if (headerEnd < 0) break;
    const headers = body.subarray(cursor, headerEnd).toString("latin1");
    const contentStart = headerEnd + 4;
    const nextBoundary = body.indexOf(delimiter, contentStart);
    if (nextBoundary < 0) break;
    const contentEnd =
      body.subarray(nextBoundary - 2, nextBoundary).toString() === "\r\n"
        ? nextBoundary - 2
        : nextBoundary;
    const disposition =
      /content-disposition:\s*form-data;([^\r\n]+)/i.exec(headers)?.[1] ?? "";
    const name = /(?:^|;)\s*name="([^"]*)"/i.exec(disposition)?.[1];
    if (!name) {
      cursor = nextBoundary;
      continue;
    }
    const filename = /(?:^|;)\s*filename="([^"]*)"/i.exec(disposition)?.[1];
    const value = body.subarray(contentStart, contentEnd);
    if (filename !== undefined) {
      const mimeType =
        /content-type:\s*([^\r\n]+)/i.exec(headers)?.[1]?.trim() ??
        "application/octet-stream";
      result[name] = new File([value], filename, { type: mimeType });
    } else {
      result[name] = value.toString("utf8");
    }
    cursor = nextBoundary;
  }
  return result;
}

function sanitizeFolderName(value: string) {
  return value
    .replace(/[\u0000-\u001f/\\]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

function safeFilename(value: string) {
  return value.replace(/[\r\n"]/g, "_");
}

async function* webStreamChunks(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      yield Buffer.from(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export default adminFilesRoutes;
