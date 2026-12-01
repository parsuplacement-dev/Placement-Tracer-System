import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  DriveOrganizationStatus,
  FormResponse,
  FormResponseSource,
  FormResponseStatus,
  ResponseDeletionStatus,
} from "../../types/forms.ts";
import type { SurveyDocument } from "../../types/survey-document.ts";

interface FormResponseRow {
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

interface FormResponseDocumentRow {
  id: string;
  filename: string;
  mime_type: string;
  size: number;
  google_drive_file_id: string;
  google_drive_folder_id: string;
  document_type: "employment" | "awards" | null;
  upload_key: string | null;
  uploaded_at: string;
  metadata: Record<string, unknown> | null;
}

function mapFormResponse(row: FormResponseRow): FormResponse {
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

function mapFormResponseDocument(row: FormResponseDocumentRow): SurveyDocument {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    size: row.size,
    googleDriveFileId: row.google_drive_file_id,
    googleDriveFolderId: row.google_drive_folder_id,
    documentType: row.document_type ?? undefined,
    uploadKey: row.upload_key ?? undefined,
    uploadedAt: row.uploaded_at,
    metadata: row.metadata ?? {},
  };
}

export async function getActiveFormResponse(
  client: SupabaseClient,
  responseId: string,
) {
  const { data, error } = await client
    .from("form_responses")
    .select("*")
    .eq("id", responseId)
    .eq("deletion_status", "active")
    .maybeSingle();

  if (error) throw error;
  const row: FormResponseRow | null = data;
  return row ? mapFormResponse(row) : null;
}

export async function getFormResponseForDeletion(
  client: SupabaseClient,
  responseId: string,
) {
  const { data, error } = await client
    .from("form_responses")
    .select("*")
    .eq("id", responseId)
    .in("deletion_status", ["active", "deleting", "delete_failed"])
    .maybeSingle();

  if (error) throw error;
  const row: FormResponseRow | null = data;
  return row ? mapFormResponse(row) : null;
}

export async function getFormResponseForUserDeletion(
  client: SupabaseClient,
  studyPeriodId: string,
  userId: string,
) {
  const { data, error } = await client
    .from("form_responses")
    .select("*")
    .eq("study_period_id", studyPeriodId)
    .eq("user_id", userId)
    .in("deletion_status", ["active", "deleting", "delete_failed"])
    .maybeSingle();

  if (error) throw error;
  const row: FormResponseRow | null = data;
  return row ? mapFormResponse(row) : null;
}

export async function claimFormResponseDeletion(
  client: SupabaseClient,
  responseId: string,
) {
  const { data, error } = await client
    .from("form_responses")
    .update({ deletion_status: "deleting" })
    .eq("id", responseId)
    .in("deletion_status", ["active", "delete_failed"])
    .neq("drive_organization_status", "organizing")
    .select()
    .maybeSingle();

  if (error) throw error;
  const row: FormResponseRow | null = data;
  return row ? mapFormResponse(row) : null;
}

export async function getFormResponseDeletionStatus(
  client: SupabaseClient,
  responseId: string,
) {
  const { data, error } = await client
    .from("form_responses")
    .select("deletion_status")
    .eq("id", responseId)
    .maybeSingle();

  if (error) throw error;
  return (data?.deletion_status as ResponseDeletionStatus | undefined) ?? null;
}

export async function markFormResponseDeletionFailed(
  client: SupabaseClient,
  responseId: string,
) {
  const { error } = await client
    .from("form_responses")
    .update({ deletion_status: "delete_failed" })
    .eq("id", responseId)
    .eq("deletion_status", "deleting");

  if (error) throw error;
}

export async function deleteFormResponse(
  client: SupabaseClient,
  responseId: string,
) {
  const { error } = await client
    .from("form_responses")
    .delete()
    .eq("id", responseId)
    .eq("deletion_status", "deleting");

  if (error) throw error;
}

export async function getAllFormResponseDocuments(
  client: SupabaseClient,
  responseId: string,
) {
  const { data, error } = await client
    .from("form_response_documents")
    .select("*")
    .eq("response_id", responseId)
    .order("uploaded_at", { ascending: false });

  if (error) throw error;
  const rows: FormResponseDocumentRow[] = data;
  return rows.map(mapFormResponseDocument);
}

export async function updateManualFormResponse(
  client: SupabaseClient,
  input: {
    responseId: string;
    respondentName?: string;
    respondentEmail?: string;
    answers: Record<string, unknown>;
  },
) {
  const { data, error } = await client
    .from("form_responses")
    .update({
      respondent_name: input.respondentName?.trim() || null,
      respondent_email: input.respondentEmail?.trim().toLowerCase() || null,
      answers: input.answers,
      drive_organization_status: "pending",
      drive_organization_error: null,
    })
    .eq("id", input.responseId)
    .eq("source", "admin_import")
    .eq("deletion_status", "active")
    .select()
    .maybeSingle();

  if (error) throw error;
  const row: FormResponseRow | null = data;
  return row ? mapFormResponse(row) : null;
}

export class ManualImportConflictError extends Error {
  constructor() {
    super("The manual import session cannot be resumed.");
    this.name = "ManualImportConflictError";
  }
}

async function findManualResponseByImportToken(
  client: SupabaseClient,
  input: {
    importToken: string;
    enteredByUserId: string;
    studyPeriodId: string;
  },
) {
  const { data, error } = await client
    .from("form_responses")
    .select("*")
    .eq("source", "admin_import")
    .eq("import_token", input.importToken)
    .eq("entered_by_user_id", input.enteredByUserId)
    .eq("study_period_id", input.studyPeriodId)
    .eq("import_status", "processing")
    .eq("deletion_status", "active")
    .maybeSingle();

  if (error) throw error;
  const row: FormResponseRow | null = data;
  return row ? mapFormResponse(row) : null;
}

async function findManualDraftForStudy(
  client: SupabaseClient,
  enteredByUserId: string,
  studyPeriodId: string,
) {
  const { data, error } = await client
    .from("form_responses")
    .select("*")
    .eq("source", "admin_import")
    .eq("entered_by_user_id", enteredByUserId)
    .eq("study_period_id", studyPeriodId)
    .eq("status", "draft")
    .eq("import_status", "processing")
    .eq("deletion_status", "active")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;
  const row = data as FormResponseRow & { import_token: string };
  return {
    response: mapFormResponse(row),
    importToken: row.import_token,
  };
}

export async function createManualFormResponse(
  client: SupabaseClient,
  input: {
    studyPeriodId: string;
    enteredByUserId: string;
    respondentName?: string;
    respondentEmail?: string;
    answers: Record<string, unknown>;
    importToken: string;
    status?: FormResponseStatus;
  },
) {
  const status = input.status ?? "submitted";
  const values = {
    study_period_id: input.studyPeriodId,
    user_id: null,
    source: "admin_import" as const,
    respondent_name: input.respondentName?.trim() || null,
    respondent_email: input.respondentEmail?.trim().toLowerCase() || null,
    entered_by_user_id: input.enteredByUserId,
    status,
    answers: input.answers,
    submitted_at: status === "submitted" ? new Date().toISOString() : null,
    import_status: "processing" as const,
    import_token: input.importToken,
    drive_organization_status: "pending" as const,
    drive_organization_error: null,
  };

  const existing = await findManualResponseByImportToken(client, input);
  if (existing) {
    const { data, error } = await client
      .from("form_responses")
      .update(values)
      .eq("id", existing.id)
      .eq("source", "admin_import")
      .eq("entered_by_user_id", input.enteredByUserId)
      .eq("study_period_id", input.studyPeriodId)
      .eq("import_status", "processing")
      .eq("deletion_status", "active")
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new ManualImportConflictError();
    return {
      response: mapFormResponse(data as FormResponseRow),
      importToken: input.importToken,
    };
  }

  const resumableDraft = await findManualDraftForStudy(
    client,
    input.enteredByUserId,
    input.studyPeriodId,
  );
  if (resumableDraft) {
    const { data, error } = await client
      .from("form_responses")
      .update({ ...values, import_token: resumableDraft.importToken })
      .eq("id", resumableDraft.response.id)
      .eq("source", "admin_import")
      .eq("entered_by_user_id", input.enteredByUserId)
      .eq("study_period_id", input.studyPeriodId)
      .eq("status", "draft")
      .eq("import_status", "processing")
      .eq("deletion_status", "active")
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new ManualImportConflictError();
    return {
      response: mapFormResponse(data as FormResponseRow),
      importToken: resumableDraft.importToken,
    };
  }

  const { data, error } = await client
    .from("form_responses")
    .insert(values)
    .select()
    .single();
  if (error?.code === "23505") {
    const concurrent = await findManualResponseByImportToken(client, input);
    if (concurrent) {
      return { response: concurrent, importToken: input.importToken };
    }

    const existingDraft = await findManualDraftForStudy(
      client,
      input.enteredByUserId,
      input.studyPeriodId,
    );
    if (existingDraft) {
      const { data: updated, error: updateError } = await client
        .from("form_responses")
        .update({ ...values, import_token: existingDraft.importToken })
        .eq("id", existingDraft.response.id)
        .eq("source", "admin_import")
        .eq("entered_by_user_id", input.enteredByUserId)
        .eq("study_period_id", input.studyPeriodId)
        .eq("status", "draft")
        .eq("import_status", "processing")
        .eq("deletion_status", "active")
        .select()
        .maybeSingle();
      if (updateError) throw updateError;
      if (!updated) throw new ManualImportConflictError();
      return {
        response: mapFormResponse(updated as FormResponseRow),
        importToken: existingDraft.importToken,
      };
    }
    throw new ManualImportConflictError();
  }
  if (error) throw error;
  return {
    response: mapFormResponse(data as FormResponseRow),
    importToken: input.importToken,
  };
}

export async function setManualImportStatus(
  client: SupabaseClient,
  responseId: string,
  importStatus: "processing" | "completed" | "failed",
) {
  const { data, error } = await client
    .from("form_responses")
    .update({ import_status: importStatus })
    .eq("id", responseId)
    .eq("source", "admin_import")
    .select("id")
    .maybeSingle();

  if (error) throw error;
  return Boolean(data);
}

export async function getActiveFormResponseForUser(
  client: SupabaseClient,
  studyPeriodId: string,
  userId: string,
) {
  const { data, error } = await client
    .from("form_responses")
    .select("*")
    .eq("study_period_id", studyPeriodId)
    .eq("user_id", userId)
    .eq("deletion_status", "active")
    .maybeSingle();

  if (error) throw error;
  const row: FormResponseRow | null = data;
  return row ? mapFormResponse(row) : null;
}

export async function listActiveFormResponsesForUser(
  client: SupabaseClient,
  userId: string,
) {
  const { data, error } = await client
    .from("form_responses")
    .select("*")
    .eq("user_id", userId)
    .eq("deletion_status", "active")
    .order("created_at", { ascending: false });

  if (error) throw error;
  const rows: FormResponseRow[] = data;
  return rows.map(mapFormResponse);
}

export async function getLatestOpenManualDraftForAdmin(
  client: SupabaseClient,
  enteredByUserId: string,
) {
  const { data, error } = await client
    .from("form_responses")
    .select("*, study_periods!inner(lifecycle_status)")
    .eq("source", "admin_import")
    .eq("entered_by_user_id", enteredByUserId)
    .eq("status", "draft")
    .eq("import_status", "processing")
    .eq("deletion_status", "active")
    .eq("study_periods.lifecycle_status", "open")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;
  const row = data as FormResponseRow & { import_token: string };
  return {
    response: mapFormResponse(row),
    importToken: row.import_token,
  };
}

export class StaleFormResponseError extends Error {
  constructor() {
    super("The response was updated elsewhere.");
    this.name = "StaleFormResponseError";
  }
}

export async function saveAlumniFormResponse(
  client: SupabaseClient,
  input: {
    studyPeriodId: string;
    userId: string;
    status: FormResponseRow["status"];
    answers: Record<string, unknown>;
    expectedUpdatedAt?: string;
  },
) {
  const { data, error } = await client.rpc("save_alumni_response_with_audit", {
    target_study_period_id: input.studyPeriodId,
    target_user_id: input.userId,
    next_status: input.status,
    next_answers: input.answers,
    expected_content_updated_at: input.expectedUpdatedAt ?? null,
  });

  if (error?.message.includes("STALE_FORM_RESPONSE")) {
    throw new StaleFormResponseError();
  }
  if (error) throw error;

  const result = data as {
    response: FormResponseRow;
    shouldOrganize: boolean;
  };
  return {
    response: mapFormResponse(result.response),
    shouldOrganize: result.shouldOrganize,
  };
}

export async function getReadyFormResponseDocuments(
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
  const rows: FormResponseDocumentRow[] = data;
  return rows.map(mapFormResponseDocument);
}
