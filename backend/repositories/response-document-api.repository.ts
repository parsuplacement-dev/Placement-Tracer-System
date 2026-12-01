import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  DriveOrganizationStatus,
  FormResponse,
  FormResponseSource,
  FormResponseStatus,
  ResponseDeletionStatus,
  StudyContext,
  StudyPeriodStatus,
} from "../../types/forms.ts";
import type { SurveyDocument } from "../../types/survey-document.ts";
import type { ApiAuthUser } from "../auth/session.ts";

interface ResponseRow {
  id: string;
  study_period_id: string;
  user_id: string | null;
  source: FormResponseSource;
  respondent_name: string | null;
  respondent_email: string | null;
  entered_by_user_id: string | null;
  status: FormResponseStatus;
  answers: Record<string, unknown>;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  deletion_status: ResponseDeletionStatus;
  drive_organization_status: DriveOrganizationStatus;
  drive_organization_error: string | null;
  drive_organized_at: string | null;
}

interface DocumentRow extends Record<string, unknown> {
  id: string;
  response_id: string;
  filename: string;
  mime_type: string;
  size: number;
  google_drive_file_id: string;
  google_drive_folder_id: string;
  document_type: "employment" | "awards" | null;
  upload_key: string | null;
  uploaded_at: string;
  metadata: Record<string, unknown> | null;
  upload_status: "staged" | "ready";
}

function mapResponse(row: ResponseRow): FormResponse {
  return {
    id: row.id,
    studyPeriodId: row.study_period_id,
    userId: row.user_id,
    source: row.source,
    respondentName: row.respondent_name,
    respondentEmail: row.respondent_email,
    enteredByUserId: row.entered_by_user_id,
    status: row.status,
    answers: row.answers,
    submittedAt: row.submitted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletionStatus: row.deletion_status,
    driveOrganizationStatus: row.drive_organization_status,
    driveOrganizationError: row.drive_organization_error,
    driveOrganizedAt: row.drive_organized_at,
  };
}

function mapDocument(row: DocumentRow): SurveyDocument {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    size: Number(row.size),
    googleDriveFileId: row.google_drive_file_id,
    googleDriveFolderId: row.google_drive_folder_id,
    documentType: row.document_type ?? undefined,
    uploadKey: row.upload_key ?? undefined,
    uploadedAt: row.uploaded_at,
    metadata: row.metadata ?? {},
  };
}

export async function getResponse(client: SupabaseClient, responseId: string) {
  const { data, error } = await client
    .from("form_responses")
    .select("*")
    .eq("id", responseId)
    .eq("deletion_status", "active")
    .maybeSingle();
  if (error) throw error;
  return data ? mapResponse(data as ResponseRow) : null;
}

export async function getResponseStudyContext(
  client: SupabaseClient,
  studyPeriodId: string,
) {
  const { data, error } = await client
    .from("study_contexts")
    .select("*")
    .eq("id", studyPeriodId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const row = data as {
    id: string;
    form_id: string;
    form_version_id: string;
    academic_year: string;
    title: string;
    opens_at: string;
    closes_at: string;
    archived_at: string | null;
    status: StudyPeriodStatus;
    definition: StudyContext["definition"];
  };
  return {
    study: {
      id: row.id,
      formId: row.form_id,
      formVersionId: row.form_version_id,
      academicYear: row.academic_year,
      title: row.title,
      opensAt: row.opens_at,
      closesAt: row.closes_at,
      archivedAt: row.archived_at,
      status: row.status,
    },
    definition: row.definition,
  } satisfies StudyContext;
}

export async function getDocument(client: SupabaseClient, documentId: string) {
  const { data, error } = await client
    .from("form_response_documents")
    .select("*")
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw error;
  return data as DocumentRow | null;
}

export async function deleteDocument(
  client: SupabaseClient,
  documentId: string,
) {
  const { data, error } = await client
    .from("form_response_documents")
    .delete()
    .eq("id", documentId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function getDocumentByUploadKey(
  client: SupabaseClient,
  responseId: string,
  uploadKey: string,
) {
  const { data, error } = await client
    .from("form_response_documents")
    .select("*")
    .eq("response_id", responseId)
    .eq("upload_key", uploadKey)
    .eq("upload_status", "ready")
    .maybeSingle();
  if (error) throw error;
  return data ? mapDocument(data as DocumentRow) : null;
}

export async function getReadyDocuments(
  client: SupabaseClient,
  responseId: string,
) {
  const { data, error } = await client
    .from("form_response_documents")
    .select("*")
    .eq("response_id", responseId)
    .eq("upload_status", "ready")
    .order("uploaded_at", { ascending: false });
  if (error) throw error;
  return (data as DocumentRow[]).map(mapDocument);
}

export async function createDocument(
  client: SupabaseClient,
  input: {
    responseId: string;
    documentType: "employment" | "awards";
    uploadKey: string;
    filename: string;
    mimeType: string;
    size: number;
    googleDriveFileId: string;
    googleDriveFolderId: string;
    webViewLink?: string;
  },
) {
  const { data, error } = await client
    .from("form_response_documents")
    .insert({
      response_id: input.responseId,
      document_type: input.documentType,
      filename: input.filename,
      mime_type: input.mimeType,
      size: input.size,
      google_drive_file_id: input.googleDriveFileId,
      google_drive_folder_id: input.googleDriveFolderId,
      upload_key: input.uploadKey,
      upload_status: "staged",
      metadata: { source: "google-drive", webViewLink: input.webViewLink },
    })
    .select()
    .single();
  if (error) throw error;
  return data as DocumentRow;
}

export async function markDocumentReady(
  client: SupabaseClient,
  documentId: string,
) {
  const { data, error } = await client
    .from("form_response_documents")
    .update({ upload_status: "ready" })
    .eq("id", documentId)
    .eq("upload_status", "staged")
    .select()
    .single();
  if (error) throw error;
  return mapDocument(data as DocumentRow);
}

export async function recordDocumentAudit(
  client: SupabaseClient,
  user: Pick<ApiAuthUser, "id" | "name" | "email">,
  event: {
    action: "document.deleted" | "document.uploaded";
    targetId: string;
    metadata: Record<string, unknown>;
  },
) {
  try {
    const { error } = await client.from("security_audit_events").insert({
      actor_user_id: user.id,
      actor_name: user.name,
      actor_email: user.email,
      action: event.action,
      target_type: "form_response_document",
      target_id: event.targetId,
      metadata: event.metadata,
    });
    if (error) throw error;
  } catch (error) {
    console.error("Failed to record security audit event:", {
      action: event.action,
      targetType: "form_response_document",
      error,
    });
  }
}
