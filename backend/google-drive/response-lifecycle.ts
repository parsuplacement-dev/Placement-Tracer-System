import type { SupabaseClient } from "@supabase/supabase-js";
import type { FormResponse } from "../../types/forms.ts";
import { runDriveOrganization } from "../../lib/google-drive/organization-lifecycle.ts";
import { getReadyFormResponseDocuments } from "../repositories/form-response-views.ts";
import {
  deleteDriveFile,
  getResponseDocumentFolder,
} from "./response-document-files.ts";

export async function organizeResponseDriveFolder(
  client: SupabaseClient,
  response: FormResponse,
) {
  await runDriveOrganization({
    markStarted: async () => {
      const { data, error } = await client
        .from("form_responses")
        .update({
          drive_organization_status: "organizing",
          drive_organization_error: null,
        })
        .eq("id", response.id)
        .eq("deletion_status", "active")
        .select("id")
        .maybeSingle();
      if (error) throw error;
      return Boolean(data);
    },
    organize: async () => {
      const documents = await getReadyFormResponseDocuments(
        client,
        response.id,
      );
      await Promise.all(
        (["employment", "awards"] as const).map((documentType) =>
          getResponseDocumentFolder(client, {
            response,
            documents,
            documentType,
          }),
        ),
      );
    },
    markOrganized: async () => {
      const { error } = await client
        .from("form_responses")
        .update({
          drive_organization_status: "organized",
          drive_organization_error: null,
          drive_organized_at: new Date().toISOString(),
        })
        .eq("id", response.id)
        .eq("deletion_status", "active");
      if (error) throw error;
    },
    markFailed: async (cause) => {
      const message =
        cause instanceof Error
          ? cause.message
          : "Unknown Drive organization error";
      const { error } = await client
        .from("form_responses")
        .update({
          drive_organization_status: "failed",
          drive_organization_error: message.slice(0, 1000),
        })
        .eq("id", response.id)
        .eq("deletion_status", "active");
      if (error) throw error;
    },
  });
}

export async function deleteResponseDriveData(
  client: SupabaseClient,
  responseId: string,
) {
  const [documents, foldersResult] = await Promise.all([
    client
      .from("form_response_documents")
      .select("google_drive_file_id")
      .eq("response_id", responseId),
    client
      .from("google_drive_folders")
      .select("folder_key,google_drive_folder_id")
      .like("folder_key", `%:response:${responseId}%`),
  ]);
  if (documents.error) throw documents.error;
  if (foldersResult.error) throw foldersResult.error;

  const folders = (foldersResult.data ?? []).filter(
    (folder) =>
      folder.folder_key.endsWith(`:response:${responseId}`) ||
      folder.folder_key.includes(`:response:${responseId}:`),
  );
  const fileIds = (documents.data ?? []).map(
    (document) => document.google_drive_file_id,
  );
  const folderIds = folders
    .sort((left, right) => right.folder_key.length - left.folder_key.length)
    .map((folder) => folder.google_drive_folder_id);
  const cleanupResults = await Promise.allSettled(
    [...fileIds, ...folderIds].map((fileId) => deleteDriveFile(client, fileId)),
  );
  const failures = cleanupResults.filter(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failures.length > 0) {
    throw new AggregateError(
      failures.map((failure) => failure.reason),
      "One or more response Drive resources could not be deleted.",
    );
  }

  if (folders.length > 0) {
    const { error } = await client
      .from("google_drive_folders")
      .delete()
      .in(
        "folder_key",
        folders.map((folder) => folder.folder_key),
      );
    if (error) throw error;
  }
}
