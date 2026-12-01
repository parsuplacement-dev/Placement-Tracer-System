import { supabase } from "@/lib/supabase/server";
import type { AdminResponseSummaryRow } from "./admin-response-summary";
import {
  listAdminResponseSummaries as listAdminResponseSummariesForClient,
  mapAdminResponseSummary,
} from "./admin-response-summary";

export function listAdminResponseSummaries(
  options: Parameters<typeof listAdminResponseSummariesForClient>[1],
) {
  return listAdminResponseSummariesForClient(supabase, options);
}

interface DashboardSummaryRow {
  study_counts: {
    study_period_id: string;
    response_count: number;
    submitted_count: number;
  }[];
  submitted_count: number;
  employment_counts: {
    employed: number;
    unemployed: number;
    never_employed: number;
  };
  program_counts: { program: string; count: number }[];
  recent_responses: AdminResponseSummaryRow[];
}

/** Aggregate all scoped responses in PostgreSQL; transfer only totals and five recent rows. */
export async function getAdminDashboardSummary(
  allowedProgramValues: string[] | null = null,
) {
  const { data, error } = await supabase.rpc("admin_dashboard_summary", {
    allowed_program_values: allowedProgramValues,
  });
  if (error) throw error;
  const summary = data as DashboardSummaryRow;
  return {
    studyCounts: summary.study_counts,
    submittedCount: summary.submitted_count,
    employmentCounts: summary.employment_counts,
    programCounts: summary.program_counts.map(
      ({ program, count }): [string, number] => [program, count],
    ),
    recentResponses: summary.recent_responses.map(mapAdminResponseSummary),
  };
}
