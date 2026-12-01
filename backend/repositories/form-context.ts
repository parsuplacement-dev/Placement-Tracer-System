import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  FormDefinition,
  StudyContext,
  StudyPeriod,
} from "../../types/forms.ts";

interface StudyContextRow {
  id: string;
  form_id: string;
  form_version_id: string;
  academic_year: string;
  title: string;
  opens_at: string;
  closes_at: string;
  archived_at: string | null;
  status: StudyPeriod["status"];
  definition: FormDefinition;
}

function mapStudyContext(row: StudyContextRow): StudyContext {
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
  };
}

export async function getStudyContext(
  client: SupabaseClient,
  studyPeriodId: string,
) {
  const { data, error } = await client
    .from("study_contexts")
    .select("*")
    .eq("id", studyPeriodId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapStudyContext(data as StudyContextRow) : null;
}

export async function getOpenStudyByFormSlug(
  client: SupabaseClient,
  slug: string,
) {
  const { data, error } = await client
    .rpc("get_open_study_context", { target_slug: slug })
    .maybeSingle();
  if (error) throw error;
  return data ? mapStudyContext(data as StudyContextRow) : null;
}
