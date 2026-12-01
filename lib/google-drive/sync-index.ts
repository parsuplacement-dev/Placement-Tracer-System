import { randomUUID } from "node:crypto";
import {
  deleteDriveIndexItemsOlderThan,
  deleteIndexedDriveItems,
  getIndexedDriveItems,
  listIndexedDriveDescendantIds,
  upsertDriveIndexItems,
  type DriveIndexInput,
  deleteMissingResponseDocumentRecords,
} from "../repositories/google-drive-items.repository.ts";
import {
  claimGoogleDriveSync,
  advanceGoogleDriveSync,
  getGoogleDriveSyncState,
  renewGoogleDriveSync,
  releaseGoogleDriveSync,
} from "../repositories/google-drive-sync.repository.ts";
import {
  deleteRegisteredDriveFoldersByIds,
  deleteUnseenRegisteredDriveFolders,
  updateRegisteredDriveFolderById,
} from "../repositories/google-drive-folders.repository.ts";
import { DRIVE_FOLDER_MIME_TYPE, getDriveRootId } from "./browser.ts";
import { drive } from "./client.ts";

const INDEX_READINESS_TTL_MS = 30_000;
let indexReadyUntil = 0;
let syncPromise: Promise<DriveIndexSyncResult> | null = null;

interface DriveFile {
  id?: string | null;
  name?: string | null;
  mimeType?: string | null;
  size?: string | number | null;
  modifiedTime?: string | null;
  webViewLink?: string | null;
  parents?: string[] | null;
  trashed?: boolean | null;
}

export interface DriveChange {
  fileId?: string | null;
  removed?: boolean | null;
  file?: DriveFile | null;
}

interface IndexedDriveItem {
  id: string;
  parentId: string | null;
  isFolder: boolean;
}

export interface DriveIndexChangeAdapter {
  getIndexedItems(
    rootId: string,
    fileIds: string[],
  ): Promise<IndexedDriveItem[]>;
  upsertItems(items: DriveIndexInput[]): Promise<void>;
  indexFolderSubtree(
    rootId: string,
    folderId: string,
  ): Promise<DriveIndexInput[]>;
  updateRegisteredFolder(item: DriveIndexInput): Promise<void>;
  listDescendantIds(folderId: string): Promise<string[]>;
  deleteIndexedItems(fileIds: string[]): Promise<void>;
  deleteRegisteredFolders(folderIds: string[]): Promise<void>;
  deleteMissingDocuments(fileIds?: string[]): Promise<number>;
}

export interface DriveIndexSyncResult {
  mode: "full" | "incremental" | "skipped";
  itemsIndexed: number;
  foldersIndexed: number;
  itemsRemoved: number;
  registeredFoldersRemoved: number;
  documentsRemoved: number;
  changesApplied: number;
  syncedAt: string;
  busy?: boolean;
}

function toIndexItem(
  file: DriveFile,
  rootId: string,
  parentId: string | null,
  syncedAt: string,
): DriveIndexInput | null {
  if (!file.id || !file.name || !file.mimeType) return null;

  return {
    id: file.id,
    rootId,
    parentId,
    name: file.name,
    mimeType: file.mimeType,
    isFolder: file.mimeType === DRIVE_FOLDER_MIME_TYPE,
    size: file.size == null ? null : Number(file.size),
    modifiedTime: file.modifiedTime ?? null,
    webViewLink: file.webViewLink ?? null,
    syncedAt,
  };
}

function isFolder(file: DriveFile) {
  return file.mimeType === DRIVE_FOLDER_MIME_TYPE;
}

function asIndexedItem(item: DriveIndexInput): IndexedDriveItem {
  return { id: item.id, parentId: item.parentId, isFolder: item.isFolder };
}

export async function applyDriveChangeBatch(
  rootId: string,
  changes: DriveChange[],
  adapter: DriveIndexChangeAdapter,
) {
  const changesById = new Map<string, DriveChange>();
  for (const change of changes) {
    const fileId = change.fileId ?? change.file?.id;
    if (fileId) changesById.set(fileId, { ...change, fileId });
  }

  if (changesById.size === 0) {
    return {
      itemsIndexed: 0,
      foldersIndexed: 0,
      itemsRemoved: 0,
      documentsRemoved: 0,
    };
  }

  const changedItems = [...changesById.values()];
  const lookupIds = changedItems.flatMap((change) => [
    change.fileId!,
    ...(change.file?.parents ?? []),
  ]);
  const knownItems = new Map(
    (await adapter.getIndexedItems(rootId, lookupIds)).map((item) => [
      item.id,
      item,
    ]),
  );
  const indexedAtStart = new Set(knownItems.keys());
  const upserted = new Map<string, DriveIndexInput>();
  const removals = new Set<string>();
  const scannedFolders = new Set<string>();
  const pendingFolders = new Map(
    changedItems
      .filter(
        (change) =>
          change.file &&
          isFolder(change.file) &&
          !change.removed &&
          !change.file.trashed,
      )
      .map((change) => [change.fileId!, change]),
  );

  while (pendingFolders.size > 0) {
    let madeProgress = false;

    for (const [fileId, change] of pendingFolders) {
      const file = change.file!;
      const parentId = (file.parents ?? []).find(
        (parent) =>
          parent === rootId || knownItems.get(parent)?.isFolder === true,
      );

      if (!parentId) continue;

      const item = toIndexItem(
        file,
        rootId,
        parentId,
        new Date().toISOString(),
      );
      if (!item) {
        pendingFolders.delete(fileId);
        madeProgress = true;
        continue;
      }

      await adapter.upsertItems([item]);
      await adapter.updateRegisteredFolder(item);
      knownItems.set(item.id, asIndexedItem(item));
      upserted.set(item.id, item);
      pendingFolders.delete(fileId);
      madeProgress = true;

      if (!indexedAtStart.has(fileId) && !scannedFolders.has(fileId)) {
        scannedFolders.add(fileId);
        const descendants = await adapter.indexFolderSubtree(rootId, fileId);
        for (const descendant of descendants) {
          knownItems.set(descendant.id, asIndexedItem(descendant));
          upserted.set(descendant.id, descendant);
          if (descendant.isFolder) scannedFolders.add(descendant.id);
        }
      }
    }

    if (!madeProgress) break;
  }

  for (const fileId of pendingFolders.keys()) {
    if (indexedAtStart.has(fileId)) removals.add(fileId);
    pendingFolders.delete(fileId);
  }

  for (const change of changedItems) {
    const fileId = change.fileId!;
    if (fileId === rootId) continue;

    if (change.file && isFolder(change.file)) {
      if (
        (change.removed || change.file.trashed) &&
        indexedAtStart.has(fileId)
      ) {
        removals.add(fileId);
      }
      continue;
    }

    if (change.removed || !change.file || change.file.trashed) {
      if (indexedAtStart.has(fileId)) removals.add(fileId);
      continue;
    }

    const parentId = (change.file.parents ?? []).find(
      (parent) =>
        parent === rootId || knownItems.get(parent)?.isFolder === true,
    );
    if (parentId) {
      const item = toIndexItem(
        change.file,
        rootId,
        parentId,
        new Date().toISOString(),
      );
      if (item) {
        upserted.set(item.id, item);
        knownItems.set(item.id, asIndexedItem(item));
      }
    } else if (indexedAtStart.has(fileId)) {
      removals.add(fileId);
    }
  }

  const itemsToUpsert = [...upserted.values()].filter((item) => !item.isFolder);
  await adapter.upsertItems(itemsToUpsert);

  const removedIds = new Set<string>();
  for (const fileId of removals) {
    const item = knownItems.get(fileId);
    if (item?.isFolder) {
      for (const descendantId of await adapter.listDescendantIds(fileId)) {
        removedIds.add(descendantId);
      }
    } else {
      removedIds.add(fileId);
    }
  }

  if (removedIds.size > 0) {
    const ids = [...removedIds];
    await adapter.deleteIndexedItems(ids);
    await adapter.deleteRegisteredFolders(ids);
  }

  const documentsRemoved =
    removedIds.size > 0
      ? await adapter.deleteMissingDocuments([...removedIds])
      : 0;
  const allUpserted = [...upserted.values()];
  return {
    itemsIndexed: allUpserted.length,
    foldersIndexed: allUpserted.filter((item) => item.isFolder).length,
    itemsRemoved: removedIds.size,
    documentsRemoved,
  };
}

async function indexDriveFolderSubtree(
  rootId: string,
  startFolderId: string,
  renewLease?: () => Promise<void>,
) {
  const folderQueue = [startFolderId];
  const seenFolders = new Set(folderQueue);
  const indexedItems: DriveIndexInput[] = [];
  const folderBatchSize = 8;

  while (folderQueue.length > 0) {
    const folders = folderQueue.splice(0, folderBatchSize);
    const batchItems = await Promise.all(
      folders.map(async (parentId) => {
        const files: DriveFile[] = [];
        let pageToken: string | undefined;
        do {
          const response = await drive.files.list({
            q: `'${parentId.replace(/'/g, "\\'")}' in parents and trashed = false`,
            fields:
              "nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink)",
            pageSize: 1000,
            pageToken,
            spaces: "drive",
          });
          files.push(...(response.data.files ?? []));
          pageToken = response.data.nextPageToken ?? undefined;
        } while (pageToken);

        const syncedAt = new Date().toISOString();
        return files
          .map((file) => toIndexItem(file, rootId, parentId, syncedAt))
          .filter((item): item is DriveIndexInput => item !== null);
      }),
    );
    const items = batchItems.flat();

    for (const item of items) {
      indexedItems.push(item);
      if (item.isFolder && !seenFolders.has(item.id)) {
        seenFolders.add(item.id);
        folderQueue.push(item.id);
      }
    }

    for (let start = 0; start < items.length; start += 500) {
      await upsertDriveIndexItems(items.slice(start, start + 500));
    }
    if (renewLease) await renewLease();
  }

  return indexedItems;
}

async function rebuildGoogleDriveIndex(
  rootId: string,
  startedAt: string,
  renewLease: () => Promise<void>,
) {
  const rootResponse = await drive.files.get({
    fileId: rootId,
    fields: "id,name,mimeType,size,modifiedTime,webViewLink,trashed",
  });
  if (rootResponse.data.trashed) {
    throw new Error("The configured Google Drive root is in the trash.");
  }

  const root = toIndexItem(rootResponse.data, rootId, null, startedAt);
  if (!root || !root.isFolder) {
    throw new Error("The configured Google Drive root is not a folder.");
  }

  await upsertDriveIndexItems([root]);
  const descendants = await indexDriveFolderSubtree(rootId, rootId, renewLease);
  const liveFolderIds = [
    rootId,
    ...descendants.filter((item) => item.isFolder).map((item) => item.id),
  ];

  const [itemsRemoved, foldersRemoved] = await Promise.all([
    deleteDriveIndexItemsOlderThan(rootId, startedAt),
    deleteUnseenRegisteredDriveFolders(liveFolderIds, startedAt),
  ]);

  return {
    itemsIndexed: descendants.length + 1,
    foldersIndexed: liveFolderIds.length,
    itemsRemoved,
    foldersRemoved,
  };
}

function createChangeAdapter(
  rootId: string,
  leaseId: string,
): DriveIndexChangeAdapter {
  return {
    async getIndexedItems(rootId, fileIds) {
      const rows = await getIndexedDriveItems(rootId, fileIds);
      return rows.map((row) => ({
        id: row.google_drive_file_id,
        parentId: row.parent_google_drive_folder_id,
        isFolder: row.is_folder,
      }));
    },
    upsertItems: upsertDriveIndexItems,
    indexFolderSubtree: (targetRootId, folderId) =>
      indexDriveFolderSubtree(targetRootId, folderId, () =>
        renewGoogleDriveSync(rootId, leaseId),
      ),
    async updateRegisteredFolder(item) {
      if (!item.isFolder || !item.parentId) return;
      await updateRegisteredDriveFolderById({
        googleDriveFolderId: item.id,
        name: item.name,
        parentGoogleDriveFolderId: item.parentId,
      });
    },
    listDescendantIds: listIndexedDriveDescendantIds,
    deleteIndexedItems: deleteIndexedDriveItems,
    deleteRegisteredFolders: deleteRegisteredDriveFoldersByIds,
    deleteMissingDocuments: deleteMissingResponseDocumentRecords,
  };
}

function getErrorStatus(error: unknown) {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as {
    code?: number | string;
    response?: { status?: number | string };
  };
  const status = candidate.response?.status ?? candidate.code;
  const numericStatus = Number(status);
  return Number.isFinite(numericStatus) ? numericStatus : undefined;
}

async function getDriveStartPageToken() {
  const response = await drive.changes.getStartPageToken({
    supportsAllDrives: true,
  });
  if (!response.data.startPageToken) {
    throw new Error("Google Drive did not return a sync cursor.");
  }
  return response.data.startPageToken;
}

async function consumeDriveChanges(
  rootId: string,
  leaseId: string,
  initialToken: string,
) {
  let pageToken = initialToken;
  let changesApplied = 0;
  let itemsIndexed = 0;
  let foldersIndexed = 0;
  let itemsRemoved = 0;
  let documentsRemoved = 0;

  while (true) {
    const response = await drive.changes.list({
      pageToken,
      pageSize: 1000,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
      includeCorpusRemovals: true,
      fields:
        "nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,mimeType,size,modifiedTime,webViewLink,parents,trashed))",
    });
    const changes = (response.data.changes ?? []) as DriveChange[];
    const result = await applyDriveChangeBatch(
      rootId,
      changes,
      createChangeAdapter(rootId, leaseId),
    );
    const nextToken =
      response.data.nextPageToken ?? response.data.newStartPageToken;
    if (!nextToken) {
      throw new Error("Google Drive did not return the next sync cursor.");
    }

    await advanceGoogleDriveSync(rootId, leaseId, pageToken, nextToken);
    pageToken = nextToken;
    changesApplied += changes.length;
    itemsIndexed += result.itemsIndexed;
    foldersIndexed += result.foldersIndexed;
    itemsRemoved += result.itemsRemoved;
    documentsRemoved += result.documentsRemoved;

    if (!response.data.nextPageToken) break;
  }

  return {
    changesApplied,
    itemsIndexed,
    foldersIndexed,
    itemsRemoved,
    documentsRemoved,
  };
}

async function runGoogleDriveIndexSync(): Promise<DriveIndexSyncResult> {
  const rootId = getDriveRootId();

  const leaseId = randomUUID();
  const claim = await claimGoogleDriveSync(rootId, leaseId);
  if (!claim.claimed) {
    return {
      mode: "skipped",
      itemsIndexed: 0,
      foldersIndexed: 0,
      itemsRemoved: 0,
      registeredFoldersRemoved: 0,
      documentsRemoved: 0,
      changesApplied: 0,
      syncedAt: new Date().toISOString(),
      busy: true,
    };
  }

  try {
    if (claim.pageToken === null) {
      const initialToken = await getDriveStartPageToken();
      const startedAt = new Date().toISOString();
      const full = await rebuildGoogleDriveIndex(rootId, startedAt, () =>
        renewGoogleDriveSync(rootId, leaseId),
      );
      await advanceGoogleDriveSync(rootId, leaseId, null, initialToken);
      const delta = await consumeDriveChanges(rootId, leaseId, initialToken);
      await renewGoogleDriveSync(rootId, leaseId);
      const staleDocumentsRemoved =
        await deleteMissingResponseDocumentRecords();
      return {
        mode: "full",
        itemsIndexed: full.itemsIndexed + delta.itemsIndexed,
        foldersIndexed: full.foldersIndexed + delta.foldersIndexed,
        itemsRemoved: delta.itemsRemoved + full.itemsRemoved,
        registeredFoldersRemoved: full.foldersRemoved,
        documentsRemoved: staleDocumentsRemoved + delta.documentsRemoved,
        changesApplied: delta.changesApplied,
        syncedAt: new Date().toISOString(),
      };
    }

    try {
      const delta = await consumeDriveChanges(rootId, leaseId, claim.pageToken);
      return {
        mode: "incremental",
        ...delta,
        registeredFoldersRemoved: 0,
        syncedAt: new Date().toISOString(),
      };
    } catch (error) {
      if (getErrorStatus(error) !== 410) throw error;

      const replacementToken = await getDriveStartPageToken();
      const startedAt = new Date().toISOString();
      const full = await rebuildGoogleDriveIndex(rootId, startedAt, () =>
        renewGoogleDriveSync(rootId, leaseId),
      );
      const currentState = await getGoogleDriveSyncState(rootId);
      if (!currentState) {
        throw new Error("Google Drive sync state could not be loaded.");
      }
      await advanceGoogleDriveSync(
        rootId,
        leaseId,
        currentState.page_token,
        replacementToken,
      );
      const recoveredState = await getGoogleDriveSyncState(rootId);
      if (!recoveredState?.page_token) {
        throw new Error("Google Drive sync cursor could not be recovered.");
      }
      const delta = await consumeDriveChanges(
        rootId,
        leaseId,
        recoveredState.page_token,
      );
      await renewGoogleDriveSync(rootId, leaseId);
      const staleDocumentsRemoved =
        await deleteMissingResponseDocumentRecords();
      return {
        mode: "full",
        itemsIndexed: full.itemsIndexed + delta.itemsIndexed,
        foldersIndexed: full.foldersIndexed + delta.foldersIndexed,
        itemsRemoved: full.itemsRemoved + delta.itemsRemoved,
        registeredFoldersRemoved: full.foldersRemoved,
        documentsRemoved: staleDocumentsRemoved + delta.documentsRemoved,
        changesApplied: delta.changesApplied,
        syncedAt: new Date().toISOString(),
      };
    }
  } finally {
    await releaseGoogleDriveSync(rootId, leaseId);
  }
}

export async function syncGoogleDriveIndex() {
  if (syncPromise) return syncPromise;

  const promise = runGoogleDriveIndexSync();
  syncPromise = promise;
  try {
    return await promise;
  } finally {
    if (syncPromise === promise) syncPromise = null;
  }
}

export async function ensureGoogleDriveIndex() {
  if (Date.now() < indexReadyUntil) return null;
  const result = await syncGoogleDriveIndex();
  indexReadyUntil = Date.now() + INDEX_READINESS_TTL_MS;
  return result;
}
