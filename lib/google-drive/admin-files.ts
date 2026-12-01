import { getAdminFilesHierarchyKey } from "./initialize-hierarchy.ts";
import { getDriveRootId } from "./browser.ts";
import { getRegisteredDriveFolder } from "../repositories/google-drive-folders.repository.ts";
import {
  isIndexedDriveDescendant,
  requireIndexedDriveBrowserItem,
} from "../repositories/google-drive-items.repository.ts";

export async function requireAdminDirectoryItem(fileId: string) {
  const rootId = getDriveRootId();
  const adminRoot = await getRegisteredDriveFolder(
    getAdminFilesHierarchyKey(rootId),
  );

  if (!adminRoot) {
    throw new Error("The Admin Files directory has not been generated yet.");
  }

  const [item, isInsideAdminDirectory] = await Promise.all([
    requireIndexedDriveBrowserItem(fileId, rootId),
    isIndexedDriveDescendant(fileId, adminRoot.googleDriveFolderId),
  ]);

  if (!isInsideAdminDirectory) {
    throw new Error("This operation is only allowed inside Admin Files.");
  }

  return { item, rootId, adminRootId: adminRoot.googleDriveFolderId };
}
