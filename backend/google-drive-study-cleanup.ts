import { google } from "googleapis";
import {
  createGoogleDriveAuthorizationClient,
  getGoogleDriveRefreshToken,
} from "../lib/google/oauth.ts";
import { createAdminClient } from "./auth/session.ts";

const folderMimeType = "application/vnd.google-apps.folder";

type RegisteredFolder = {
  folder_key: string;
  google_drive_folder_id: string;
  name: string;
  parent_google_drive_folder_id: string;
};

function getDriveRootId() {
  const rootId = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID?.trim();
  if (!rootId) {
    throw new Error(
      "Missing required environment variable: GOOGLE_DRIVE_ROOT_FOLDER_ID",
    );
  }
  return rootId;
}

function getDrive() {
  const authorizationClient = createGoogleDriveAuthorizationClient();
  authorizationClient.setCredentials({
    refresh_token: getGoogleDriveRefreshToken(),
  });
  return google.drive({ version: "v3", auth: authorizationClient });
}

function studyFolderKey(studyId: string, rootId: string) {
  return `drive-root:${rootId}:study:${studyId}`;
}

function adminFilesFolderKey(rootId: string) {
  return `drive-root:${rootId}:admin-files`;
}

async function findRegisteredFolder(folderKey: string) {
  const { data, error } = await createAdminClient()
    .from("google_drive_folders")
    .select(
      "folder_key, google_drive_folder_id, name, parent_google_drive_folder_id",
    )
    .eq("folder_key", folderKey)
    .maybeSingle();
  if (error) throw error;
  return data as RegisteredFolder | null;
}

async function listDescendantFolders(rootFolderId: string) {
  const { data, error } = await createAdminClient()
    .from("google_drive_folders")
    .select(
      "folder_key, google_drive_folder_id, name, parent_google_drive_folder_id",
    );
  if (error) throw error;

  const folders = (data ?? []) as RegisteredFolder[];
  const descendantIds = new Set([rootFolderId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (
        descendantIds.has(folder.parent_google_drive_folder_id) &&
        !descendantIds.has(folder.google_drive_folder_id)
      ) {
        descendantIds.add(folder.google_drive_folder_id);
        changed = true;
      }
    }
  }
  return folders.filter((folder) =>
    descendantIds.has(folder.google_drive_folder_id),
  );
}

async function syncDriveIndex({
  fileId,
  rootId,
  parentId,
  name,
  modifiedTime,
}: {
  fileId: string;
  rootId: string;
  parentId: string;
  name: string;
  modifiedTime: string | null;
}) {
  const { error } = await createAdminClient().from("google_drive_items").upsert(
    {
      google_drive_file_id: fileId,
      root_google_drive_folder_id: rootId,
      parent_google_drive_folder_id: parentId,
      name,
      mime_type: folderMimeType,
      is_folder: true,
      size: null,
      modified_at: modifiedTime,
      web_view_link: null,
      last_synced_at: new Date().toISOString(),
    },
    { onConflict: "google_drive_file_id" },
  );
  if (error) throw error;
}

async function getOrCreateAdminFilesRoot(rootId: string) {
  const key = adminFilesFolderKey(rootId);
  const drive = getDrive();
  const registered = await findRegisteredFolder(key);
  let folderId = registered?.google_drive_folder_id;
  let modifiedTime: string | null = null;

  if (folderId) {
    const response = await drive.files.get({
      fileId: folderId,
      fields: "id,name,parents,trashed,modifiedTime",
    });
    if (response.data.trashed) {
      throw new Error(
        "Managed Google Drive folder is in the trash: Admin Files",
      );
    }
    const parents = response.data.parents ?? [];
    if (response.data.name !== "Admin Files" || !parents.includes(rootId)) {
      const update = await drive.files.update({
        fileId: folderId,
        addParents: parents.includes(rootId) ? undefined : rootId,
        removeParents: parents.includes(rootId) ? undefined : parents.join(","),
        requestBody:
          response.data.name === "Admin Files"
            ? undefined
            : { name: "Admin Files" },
        fields: "modifiedTime",
      });
      modifiedTime = update.data.modifiedTime ?? null;
    } else {
      modifiedTime = response.data.modifiedTime ?? null;
    }
  } else {
    const escapedRootId = rootId.replace(/'/g, "\\'");
    const found = await drive.files.list({
      q: [
        "name = 'Admin Files'",
        `mimeType = '${folderMimeType}'`,
        "trashed = false",
        `'${escapedRootId}' in parents`,
      ].join(" and "),
      fields: "files(id,name,modifiedTime)",
      spaces: "drive",
      pageSize: 1,
    });
    const candidate = found.data.files?.[0];
    if (candidate?.id) {
      folderId = candidate.id;
      modifiedTime = candidate.modifiedTime ?? null;
    } else {
      const created = await drive.files.create({
        requestBody: {
          name: "Admin Files",
          mimeType: folderMimeType,
          parents: [rootId],
        },
        fields: "id,modifiedTime",
      });
      if (!created.data.id)
        throw new Error("Failed to create Admin Files folder.");
      folderId = created.data.id;
      modifiedTime = created.data.modifiedTime ?? null;
    }
    const { error } = await createAdminClient()
      .from("google_drive_folders")
      .insert({
        folder_key: key,
        google_drive_folder_id: folderId,
        name: "Admin Files",
        parent_google_drive_folder_id: rootId,
      });
    if (error?.code === "23505") {
      const winner = await findRegisteredFolder(key);
      if (!winner) throw error;
      if (winner.google_drive_folder_id !== folderId) {
        await drive.files.delete({ fileId: folderId }).catch(() => undefined);
      }
      folderId = winner.google_drive_folder_id;
    } else if (error) {
      throw error;
    }
  }

  if (!folderId) throw new Error("Admin Files folder is unavailable.");
  const { error } = await createAdminClient()
    .from("google_drive_folders")
    .update({
      name: "Admin Files",
      parent_google_drive_folder_id: rootId,
    })
    .eq("folder_key", key);
  if (error) throw error;
  await syncDriveIndex({
    fileId: folderId,
    rootId,
    parentId: rootId,
    name: "Admin Files",
    modifiedTime,
  });
  return folderId;
}

export async function moveStudyDriveFolderToAdminFiles(studyId: string) {
  const rootId = getDriveRootId();
  const folder = await findRegisteredFolder(studyFolderKey(studyId, rootId));
  if (!folder) return false;

  const adminFolderId = await getOrCreateAdminFilesRoot(rootId);
  const drive = getDrive();
  const moved = await drive.files.update({
    fileId: folder.google_drive_folder_id,
    addParents: adminFolderId,
    removeParents: folder.parent_google_drive_folder_id,
    fields: "id,modifiedTime",
  });
  const { error } = await createAdminClient()
    .from("google_drive_folders")
    .update({ parent_google_drive_folder_id: adminFolderId })
    .eq("folder_key", folder.folder_key);
  if (error) throw error;
  await syncDriveIndex({
    fileId: folder.google_drive_folder_id,
    rootId,
    parentId: adminFolderId,
    name: folder.name,
    modifiedTime: moved.data.modifiedTime ?? null,
  });

  const descendants = await listDescendantFolders(
    folder.google_drive_folder_id,
  );
  const keyPrefix = studyFolderKey(studyId, rootId);
  for (const descendant of descendants) {
    const { error: rekeyError } = await createAdminClient()
      .from("google_drive_folders")
      .update({
        folder_key: descendant.folder_key.replace(
          keyPrefix,
          `${adminFilesFolderKey(rootId)}:deleted-study:${studyId}`,
        ),
      })
      .eq("folder_key", descendant.folder_key);
    if (rekeyError) throw rekeyError;
  }
  return true;
}

export async function deleteStudyDriveFolder(studyId: string) {
  const rootId = getDriveRootId();
  const folder = await findRegisteredFolder(studyFolderKey(studyId, rootId));
  if (!folder) return;

  const descendants = await listDescendantFolders(
    folder.google_drive_folder_id,
  );
  try {
    await getDrive().files.delete({ fileId: folder.google_drive_folder_id });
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

  const admin = createAdminClient();
  const [{ error: indexError }, { error: foldersError }] = await Promise.all([
    admin
      .from("google_drive_items")
      .delete()
      .eq("google_drive_file_id", folder.google_drive_folder_id),
    admin
      .from("google_drive_folders")
      .delete()
      .in(
        "folder_key",
        descendants.map((descendant) => descendant.folder_key),
      ),
  ]);
  if (indexError) throw indexError;
  if (foldersError) throw foldersError;
}
