import { google } from "googleapis";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FormResponse } from "../../types/forms.ts";
import type { SurveyDocument } from "../../types/survey-document.ts";
import { PROGRAM_FOLDER_MAP, PROGRAMS } from "../../lib/programs/catalog.ts";
import {
  createGoogleDriveAuthorizationClient,
  getGoogleDriveRefreshToken,
} from "../../lib/google/oauth.ts";
import { getResponseStudyContext } from "../repositories/response-document-api.repository.ts";

const DRIVE_METADATA_TIMEOUT_MS = 15_000;
const DRIVE_FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
const SESSION_LIFETIME_MS = 60 * 60 * 1000;

let driveClient: ReturnType<typeof google.drive> | undefined;
let driveAuth:
  ReturnType<typeof createGoogleDriveAuthorizationClient> | undefined;

function getDrive() {
  if (!driveClient) {
    google.options({ timeout: DRIVE_METADATA_TIMEOUT_MS });
    driveAuth = createGoogleDriveAuthorizationClient();
    driveAuth.setCredentials({ refresh_token: getGoogleDriveRefreshToken() });
    driveClient = google.drive({ version: "v3", auth: driveAuth });
  }
  return driveClient;
}

function rootId() {
  const configured = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
  if (!configured) {
    throw new Error(
      "Missing required environment variable: GOOGLE_DRIVE_ROOT_FOLDER_ID",
    );
  }
  return configured;
}

export function sanitizeDriveFilename(name: string) {
  return name.replace(/[\/\\]/g, "-");
}

export async function createResumableDriveUpload(input: {
  sessionId: string;
  filename: string;
  mimeType: string;
  size: number;
  folderId: string;
  browserOrigin: string;
}) {
  const drive = getDrive();
  const generated = await drive.files.generateIds({ count: 1, space: "drive" });
  const fileId = generated.data.ids?.[0];
  if (!fileId) throw new Error("Google Drive did not reserve a file ID.");

  getDrive();
  const accessToken = await driveAuth!.getAccessToken();
  if (!accessToken.token) throw new Error("Google Drive authorization failed.");

  const requestOptions: RequestInit & { cache: string } = {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken.token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": input.mimeType,
      "X-Upload-Content-Length": String(input.size),
      Origin: input.browserOrigin,
    },
    body: JSON.stringify({
      id: fileId,
      name: sanitizeDriveFilename(input.filename),
      parents: [input.folderId],
      appProperties: { tracerUploadSession: input.sessionId },
    }),
    signal: AbortSignal.timeout(DRIVE_METADATA_TIMEOUT_MS),
    cache: "no-store",
  };
  const response = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,modifiedTime,webViewLink,parents,appProperties",
    requestOptions,
  );
  if (!response.ok) {
    throw new Error(
      `Google Drive rejected the upload session (${response.status}).`,
    );
  }
  const uploadUrl = response.headers.get("location");
  if (!uploadUrl) throw new Error("Google Drive returned no upload location.");
  return {
    fileId,
    uploadUrl,
    expiresAt: new Date(Date.now() + SESSION_LIFETIME_MS).toISOString(),
  };
}

function isDriveNotFound(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "response" in error &&
    typeof error.response === "object" &&
    error.response !== null &&
    "status" in error.response &&
    error.response.status === 404
  );
}

function sanitizeFolderName(name: string) {
  return (
    name
      .replace(/[\u0000-\u001f/\\]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180) || "Not Specified"
  );
}

interface Folder {
  id: string;
  name: string;
}

const folderLocks = new Map<string, Promise<Folder>>();

interface FolderRecord {
  folder_key: string;
  google_drive_folder_id: string;
  name: string;
  parent_google_drive_folder_id: string;
}

async function getRegisteredFolder(client: SupabaseClient, folderKey: string) {
  const { data, error } = await client
    .from("google_drive_folders")
    .select(
      "folder_key,google_drive_folder_id,name,parent_google_drive_folder_id",
    )
    .eq("folder_key", folderKey)
    .maybeSingle();
  if (error) throw error;
  return data as FolderRecord | null;
}

async function updateDriveIndex(
  client: SupabaseClient,
  input: {
    id: string;
    rootId: string;
    parentId: string | null;
    name: string;
    mimeType: string;
    isFolder: boolean;
    size: number | null;
    modifiedTime: string | null;
    webViewLink: string | null;
  },
) {
  const { error } = await client.from("google_drive_items").upsert(
    {
      google_drive_file_id: input.id,
      root_google_drive_folder_id: input.rootId,
      parent_google_drive_folder_id: input.parentId,
      name: input.name,
      mime_type: input.mimeType,
      is_folder: input.isFolder,
      size: input.size,
      modified_at: input.modifiedTime,
      web_view_link: input.webViewLink,
      last_synced_at: new Date().toISOString(),
    },
    { onConflict: "google_drive_file_id" },
  );
  if (error) throw error;
}

async function syncFolder(
  client: SupabaseClient,
  folderId: string,
  name: string,
  parentId: string,
  folderKey: string,
) {
  const drive = getDrive();
  const response = await drive.files.get({
    fileId: folderId,
    fields: "id,name,parents,trashed,modifiedTime,webViewLink",
  });
  if (response.data.trashed) {
    throw new Error(`Managed Google Drive folder is in the trash: ${name}`);
  }
  const currentParents = response.data.parents ?? [];
  const parentChanged = !currentParents.includes(parentId);
  const nameChanged = response.data.name !== name;
  if (parentChanged || nameChanged) {
    await drive.files.update({
      fileId: folderId,
      addParents: parentChanged ? parentId : undefined,
      removeParents: parentChanged ? currentParents.join(",") : undefined,
      requestBody: nameChanged ? { name } : undefined,
      fields: "id,name,parents",
    });
  }
  const { error } = await client
    .from("google_drive_folders")
    .update({
      name,
      parent_google_drive_folder_id: parentId,
    })
    .eq("folder_key", folderKey);
  if (error) throw error;
  const configuredRoot = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
  if (configuredRoot) {
    await updateDriveIndex(client, {
      id: folderId,
      rootId: configuredRoot,
      parentId,
      name,
      mimeType: DRIVE_FOLDER_MIME_TYPE,
      isFolder: true,
      size: null,
      modifiedTime: response.data.modifiedTime ?? null,
      webViewLink: response.data.webViewLink ?? null,
    });
  }
}

async function findFolderByName(name: string, parentId: string) {
  const escapedName = name.replace(/'/g, "\\'");
  const response = await getDrive().files.list({
    q: [
      `name = '${escapedName}'`,
      `mimeType = '${DRIVE_FOLDER_MIME_TYPE}'`,
      "trashed = false",
      `'${parentId}' in parents`,
    ].join(" and "),
    fields: "files(id,name)",
    spaces: "drive",
    pageSize: 1,
  });
  const folder = response.data.files?.[0];
  return folder?.id ? { id: folder.id, name: folder.name ?? name } : null;
}

async function createFolder(name: string, parentId: string) {
  const response = await getDrive().files.create({
    requestBody: {
      name,
      mimeType: DRIVE_FOLDER_MIME_TYPE,
      parents: [parentId],
    },
    fields: "id,name",
  });
  if (!response.data.id) throw new Error(`Failed to create folder: ${name}`);
  return { id: response.data.id, name: response.data.name ?? name };
}

async function findClaimOrCreateFolder(
  client: SupabaseClient,
  input: {
    folderKey: string;
    name: string;
    parentId: string;
    existingFolderId?: string;
  },
): Promise<Folder> {
  const { folderKey, parentId } = input;
  const name = sanitizeFolderName(input.name);
  const registered = await getRegisteredFolder(client, folderKey);
  if (registered) {
    try {
      await syncFolder(
        client,
        registered.google_drive_folder_id,
        name,
        parentId,
        folderKey,
      );
      return { id: registered.google_drive_folder_id, name };
    } catch (error) {
      if (!isDriveNotFound(error)) throw error;
      const { error: deleteError } = await client
        .from("google_drive_folders")
        .delete()
        .eq("folder_key", folderKey);
      if (deleteError) throw deleteError;
    }
  }

  const found = input.existingFolderId
    ? { id: input.existingFolderId, name }
    : await findFolderByName(name, parentId);
  const candidate = found ?? (await createFolder(name, parentId));
  const wasCreated = !found;
  try {
    const { data: claimedData, error: claimError } = await client
      .from("google_drive_folders")
      .insert({
        folder_key: folderKey,
        google_drive_folder_id: candidate.id,
        name,
        parent_google_drive_folder_id: parentId,
      })
      .select(
        "folder_key,google_drive_folder_id,name,parent_google_drive_folder_id",
      )
      .single();
    if (claimError?.code === "23505") {
      const winner = await getRegisteredFolder(client, folderKey);
      if (!winner) {
        const { data: existingClaim, error } = await client
          .from("google_drive_folders")
          .select("folder_key")
          .eq("google_drive_folder_id", candidate.id)
          .maybeSingle();
        if (error) throw error;
        if (!existingClaim) {
          throw new Error(
            `Drive folder claim was lost without a winner: ${folderKey}`,
          );
        }
        const { error: rekeyError } = await client
          .from("google_drive_folders")
          .update({ folder_key: folderKey })
          .eq("folder_key", existingClaim.folder_key);
        if (rekeyError) throw rekeyError;
        await syncFolder(client, candidate.id, name, parentId, folderKey);
        return candidate;
      }
      if (wasCreated && candidate.id !== winner.google_drive_folder_id) {
        await getDrive()
          .files.delete({ fileId: candidate.id })
          .catch(() => undefined);
      }
      await syncFolder(
        client,
        winner.google_drive_folder_id,
        name,
        parentId,
        folderKey,
      );
      return { id: winner.google_drive_folder_id, name };
    }
    if (claimError) throw claimError;
    void (claimedData as FolderRecord);
    await syncFolder(client, candidate.id, name, parentId, folderKey);
    return candidate;
  } catch (error) {
    if (wasCreated) {
      await getDrive()
        .files.delete({ fileId: candidate.id })
        .catch(() => undefined);
    }
    throw error;
  }
}

async function getOrCreateManagedFolder(
  client: SupabaseClient,
  input: {
    folderKey: string;
    name: string;
    parentId: string;
    existingFolderId?: string;
  },
) {
  const pending = folderLocks.get(input.folderKey);
  if (pending) return pending;

  const creation = findClaimOrCreateFolder(client, input);
  folderLocks.set(input.folderKey, creation);
  try {
    return await creation;
  } finally {
    folderLocks.delete(input.folderKey);
  }
}

function answerText(response: FormResponse, key: string) {
  const value = response.answers[key];
  return typeof value === "string" ? value.trim() : "";
}

function keyPart(value: string) {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-") || "unknown"
  );
}

function respondentName(response: FormResponse) {
  const answerName = [
    answerText(response, "firstName"),
    answerText(response, "middleName"),
    answerText(response, "lastName"),
    answerText(response, "extensionName"),
  ]
    .filter(Boolean)
    .join(" ");
  return response.respondentName?.trim() || answerName || "Unnamed Respondent";
}

async function getResponseFolder(
  client: SupabaseClient,
  response: FormResponse,
  documents: SurveyDocument[],
) {
  const configuredRoot = rootId();
  const studyContext = await getResponseStudyContext(
    client,
    response.studyPeriodId,
  );
  if (!studyContext) {
    throw new Error("The response study period no longer exists.");
  }
  const programValue = answerText(response, "program");
  const programOption = PROGRAMS.find(
    (program) => program.value === programValue,
  );
  const programName =
    programOption?.label || programValue || "Program Not Specified";
  const programOrganization = PROGRAM_FOLDER_MAP[programValue];
  const campusName = programOrganization?.campus || "Campus Not Specified";
  const collegeName = programOrganization?.college || "College Not Specified";
  const hierarchyKey = `drive-root:${configuredRoot}`;

  const tracerRoot = await getOrCreateManagedFolder(client, {
    folderKey: hierarchyKey,
    name: "Tracer Study Responses",
    parentId: configuredRoot,
  });
  const academicYearFolder = await getOrCreateManagedFolder(client, {
    folderKey: `${hierarchyKey}:study:${response.studyPeriodId}`,
    name: studyContext.study.academicYear,
    parentId: tracerRoot.id,
  });
  const campusFolder = await getOrCreateManagedFolder(client, {
    folderKey: `${hierarchyKey}:study:${response.studyPeriodId}:campus:${keyPart(campusName)}`,
    name: campusName,
    parentId: academicYearFolder.id,
  });
  const collegeFolder = await getOrCreateManagedFolder(client, {
    folderKey: `${hierarchyKey}:study:${response.studyPeriodId}:campus:${keyPart(campusName)}:college:${keyPart(collegeName)}`,
    name: collegeName,
    parentId: campusFolder.id,
  });
  const programFolder = await getOrCreateManagedFolder(client, {
    folderKey: `${hierarchyKey}:study:${response.studyPeriodId}:program:${keyPart(programValue)}`,
    name: programName,
    parentId: collegeFolder.id,
  });
  const existingFolderId = documents[0]?.googleDriveFolderId
    ? await getDrive()
        .files.get({
          fileId: documents[0].googleDriveFolderId,
          fields: "parents",
        })
        .then((response) => response.data.parents?.[0])
        .catch(() => undefined)
    : undefined;
  return getOrCreateManagedFolder(client, {
    folderKey: `${hierarchyKey}:response:${response.id}`,
    name: `${respondentName(response)} - ${response.id}`,
    parentId: programFolder.id,
    existingFolderId: existingFolderId ?? undefined,
  });
}

export async function getUploadStagingFolder(client: SupabaseClient) {
  const configuredRoot = rootId();
  const hierarchyKey = `drive-root:${configuredRoot}`;
  const tracerRoot = await getOrCreateManagedFolder(client, {
    folderKey: hierarchyKey,
    name: "Tracer Study Responses",
    parentId: configuredRoot,
  });
  return getOrCreateManagedFolder(client, {
    folderKey: `${hierarchyKey}:upload-staging`,
    name: ".Pending Uploads",
    parentId: tracerRoot.id,
  });
}

export async function getResponseDocumentFolder(
  client: SupabaseClient,
  input: {
    response: FormResponse;
    documents: SurveyDocument[];
    documentType: "employment" | "awards";
  },
) {
  const responseFolder = await getResponseFolder(
    client,
    input.response,
    input.documents,
  );
  const configuredRoot = rootId();
  const hierarchyKey = `drive-root:${configuredRoot}`;
  const existingTypeFolderId = input.documents.find(
    (document) => document.documentType === input.documentType,
  )?.googleDriveFolderId;
  return getOrCreateManagedFolder(client, {
    folderKey: `${hierarchyKey}:response:${input.response.id}:documents:${input.documentType}`,
    name:
      input.documentType === "employment" ? "Employment Documents" : "Awards",
    parentId: responseFolder.id,
    existingFolderId: existingTypeFolderId,
  });
}

export async function deleteDriveFile(client: SupabaseClient, fileId: string) {
  try {
    await getDrive().files.delete({ fileId });
  } catch (error) {
    const status =
      typeof error === "object" &&
      error !== null &&
      "response" in error &&
      typeof error.response === "object" &&
      error.response !== null &&
      "status" in error.response
        ? error.response.status
        : undefined;
    if (status !== 404) throw error;
  }
  const { error } = await client
    .from("google_drive_items")
    .delete()
    .eq("google_drive_file_id", fileId);
  if (error) {
    console.error("Failed to remove deleted file from the Drive index:", error);
  }
}

export async function moveDriveFile(
  client: SupabaseClient,
  input: { fileId: string; fromFolderId: string; toFolderId: string },
) {
  if (input.fromFolderId === input.toFolderId) return;
  const response = await getDrive().files.update({
    fileId: input.fileId,
    addParents: input.toFolderId,
    removeParents: input.fromFolderId,
    fields: "id,parents,modifiedTime",
  });
  const { error } = await client
    .from("google_drive_items")
    .update({
      parent_google_drive_folder_id: input.toFolderId,
      modified_at: response.data.modifiedTime ?? new Date().toISOString(),
      last_synced_at: new Date().toISOString(),
    })
    .eq("google_drive_file_id", input.fileId);
  if (error) throw error;
}

export async function indexDriveFile(
  client: SupabaseClient,
  input: {
    id: string;
    parentId: string;
    name: string;
    mimeType: string;
    size: number;
    modifiedTime: string | null;
    webViewLink: string | null;
  },
) {
  await updateDriveIndex(client, {
    ...input,
    rootId: rootId(),
    isFolder: false,
  });
}

export async function getDriveFileMetadata(fileId: string) {
  return getDrive().files.get({
    fileId,
    fields:
      "id,name,mimeType,size,modifiedTime,webViewLink,parents,appProperties",
  });
}

export async function getDriveFileSignature(fileId: string) {
  return getDrive().files.get(
    { fileId, alt: "media" },
    {
      headers: { Range: "bytes=0-15" },
      responseType: "arraybuffer",
      timeout: DRIVE_METADATA_TIMEOUT_MS,
    },
  );
}
