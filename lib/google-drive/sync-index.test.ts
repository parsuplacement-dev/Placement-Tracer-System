import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DriveIndexInput } from "../repositories/google-drive-items.repository.ts";
import {
  applyDriveChangeBatch,
  type DriveChange,
  type DriveIndexChangeAdapter,
} from "./sync-index.ts";

const rootId = "drive-root";
const folderMimeType = "application/vnd.google-apps.folder";

function createAdapter({
  existing = [],
  subtreeItems = [],
  descendants = [],
}: {
  existing?: Array<{ id: string; parentId: string | null; isFolder: boolean }>;
  subtreeItems?: DriveIndexInput[];
  descendants?: string[];
} = {}) {
  const upserted: DriveIndexInput[] = [];
  const deleted: string[][] = [];
  const deletedRegistrations: string[][] = [];
  let subtreeScans = 0;
  let documentCleanupRuns = 0;

  const adapter: DriveIndexChangeAdapter = {
    async getIndexedItems(_rootId, ids) {
      return existing.filter((item) => ids.includes(item.id));
    },
    async upsertItems(items) {
      upserted.push(...items);
    },
    async indexFolderSubtree() {
      subtreeScans += 1;
      return subtreeItems;
    },
    async updateRegisteredFolder() {},
    async listDescendantIds() {
      return descendants;
    },
    async deleteIndexedItems(ids) {
      deleted.push(ids);
    },
    async deleteRegisteredFolders(ids) {
      deletedRegistrations.push(ids);
    },
    async deleteMissingDocuments() {
      documentCleanupRuns += 1;
      return 1;
    },
  };

  return {
    adapter,
    upserted,
    deleted,
    deletedRegistrations,
    get subtreeScans() {
      return subtreeScans;
    },
    get documentCleanupRuns() {
      return documentCleanupRuns;
    },
  };
}

function indexInput(
  id: string,
  parentId: string,
  isFolder: boolean,
): DriveIndexInput {
  return {
    id,
    rootId,
    parentId,
    name: id,
    mimeType: isFolder ? folderMimeType : "text/plain",
    isFolder,
    size: null,
    modifiedTime: null,
    webViewLink: null,
    syncedAt: new Date().toISOString(),
  };
}

describe("Google Drive incremental index changes", () => {
  it("indexes a newly added folder subtree once even when changes arrive out of order", async () => {
    const subtree = [
      indexInput("child-folder", "new-folder", true),
      indexInput("new-file", "child-folder", false),
    ];
    const fake = createAdapter({ subtreeItems: subtree });
    const changes: DriveChange[] = [
      {
        fileId: "child-folder",
        file: {
          id: "child-folder",
          name: "child-folder",
          mimeType: folderMimeType,
          parents: ["new-folder"],
        },
      },
      {
        fileId: "new-file",
        file: {
          id: "new-file",
          name: "new-file",
          mimeType: "text/plain",
          parents: ["child-folder"],
        },
      },
      {
        fileId: "new-folder",
        file: {
          id: "new-folder",
          name: "new-folder",
          mimeType: folderMimeType,
          parents: [rootId],
        },
      },
    ];

    const result = await applyDriveChangeBatch(rootId, changes, fake.adapter);

    assert.equal(fake.subtreeScans, 1);
    assert.equal(result.itemsIndexed, 3);
    assert.equal(result.foldersIndexed, 2);
    assert.equal(fake.deleted.length, 0);
  });

  it("removes a deleted folder subtree and cleans stale document records", async () => {
    const fake = createAdapter({
      existing: [{ id: "old-folder", parentId: rootId, isFolder: true }],
      descendants: ["old-folder", "old-file"],
    });

    const result = await applyDriveChangeBatch(
      rootId,
      [{ fileId: "old-folder", removed: true }],
      fake.adapter,
    );

    assert.deepEqual(fake.deleted, [["old-folder", "old-file"]]);
    assert.deepEqual(fake.deletedRegistrations, [["old-folder", "old-file"]]);
    assert.equal(fake.documentCleanupRuns, 1);
    assert.equal(result.itemsRemoved, 2);
    assert.equal(result.documentsRemoved, 1);
  });

  it("removes an indexed folder subtree when it is moved outside the root", async () => {
    const fake = createAdapter({
      existing: [{ id: "moved-folder", parentId: rootId, isFolder: true }],
      descendants: ["moved-folder", "moved-file"],
    });

    const result = await applyDriveChangeBatch(
      rootId,
      [
        {
          fileId: "moved-folder",
          file: {
            id: "moved-folder",
            name: "moved-folder",
            mimeType: folderMimeType,
            parents: ["outside-folder"],
          },
        },
      ],
      fake.adapter,
    );

    assert.deepEqual(fake.deleted, [["moved-folder", "moved-file"]]);
    assert.equal(result.itemsRemoved, 2);
  });

  it("removes a folder subtree when the folder is trashed", async () => {
    const fake = createAdapter({
      existing: [{ id: "trashed-folder", parentId: rootId, isFolder: true }],
      descendants: ["trashed-folder", "trashed-file"],
    });

    const result = await applyDriveChangeBatch(
      rootId,
      [
        {
          fileId: "trashed-folder",
          file: {
            id: "trashed-folder",
            name: "trashed-folder",
            mimeType: folderMimeType,
            parents: [rootId],
            trashed: true,
          },
        },
      ],
      fake.adapter,
    );

    assert.deepEqual(fake.deleted, [["trashed-folder", "trashed-file"]]);
    assert.equal(result.itemsRemoved, 2);
  });

  it("ignores changed files outside the managed root", async () => {
    const fake = createAdapter();

    const result = await applyDriveChangeBatch(
      rootId,
      [
        {
          fileId: "external-file",
          file: {
            id: "external-file",
            name: "external-file",
            mimeType: "text/plain",
            parents: ["external-folder"],
          },
        },
      ],
      fake.adapter,
    );

    assert.equal(result.itemsIndexed, 0);
    assert.equal(fake.upserted.length, 0);
    assert.equal(fake.deleted.length, 0);
  });
});
