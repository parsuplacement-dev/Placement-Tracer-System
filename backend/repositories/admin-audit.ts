import { stringify } from "csv-stringify/sync";
import type { ApiAuthUser } from "../auth/session.ts";
import { createAdminClient } from "../auth/session.ts";

type AuditEventInput = {
  action: string;
  targetType: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
};

type AuditRow = {
  id: string;
  actor_user_id: string;
  actor_name: string | null;
  actor_email: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
};

function mapAuditRow(row: AuditRow) {
  return {
    id: row.id,
    actorUserId: row.actor_user_id,
    actorName: row.actor_name,
    actorEmail: row.actor_email,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    metadata: row.metadata,
    createdAt: row.created_at,
  };
}

function escapeLikePattern(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

export async function listAdminAuditEvents({
  page,
  limit,
  search,
  category,
}: {
  page: number;
  limit: number;
  search?: string;
  category?: string;
}) {
  const from = (page - 1) * limit;
  let query = createAdminClient()
    .from("security_audit_events")
    .select(
      "id,actor_user_id,actor_name,actor_email,action,target_type,target_id,metadata,created_at",
      { count: "exact" },
    );
  if (search) {
    query = query.ilike(
      "search_text",
      `%${escapeLikePattern(search.toLowerCase())}%`,
    );
  }
  if (category) {
    if (category === "account") {
      query = query.or("action.like.account.%,action.like.accounts.%");
    } else if (category === "response") {
      query = query.or("action.like.response.%,action.like.responses.%");
    } else {
      query = query.like("action", `${escapeLikePattern(category)}.%`);
    }
  }
  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, from + limit - 1);
  if (error) throw error;
  return {
    events: (data as AuditRow[]).map(mapAuditRow),
    total: count ?? 0,
  };
}

export async function recordAdminAuditEvent(
  actor: Pick<ApiAuthUser, "id" | "name" | "email">,
  event: AuditEventInput,
) {
  const { error } = await createAdminClient()
    .from("security_audit_events")
    .insert({
      actor_user_id: actor.id,
      actor_name: actor.name,
      actor_email: actor.email,
      action: event.action,
      target_type: event.targetType,
      target_id: event.targetId ?? null,
      metadata: event.metadata ?? {},
    });
  if (error) throw error;
}

export async function recordAdminAuditEventSafely(
  actor: Pick<ApiAuthUser, "id" | "name" | "email">,
  event: AuditEventInput,
) {
  try {
    await recordAdminAuditEvent(actor, event);
    return true;
  } catch (error) {
    console.error("Failed to record security audit event:", {
      action: event.action,
      targetType: event.targetType,
      error,
    });
    return false;
  }
}

function spreadsheetSafeRecord(row: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      typeof value === "string" && /^[=+\-@\t\r]/.test(value)
        ? `'${value}`
        : value,
    ]),
  );
}

function formatAuditDate(value: string) {
  return new Date(value).toLocaleString("en-PH", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

export async function getAdminAuditExportRows(
  filters: {
    search?: string;
    category?: string;
  } = {},
) {
  const events = [];
  const limit = 1000;
  let page = 1;
  let total = 0;
  do {
    const result = await listAdminAuditEvents({ ...filters, page, limit });
    events.push(...result.events);
    total = result.total;
    page += 1;
  } while (events.length < total);
  return events.map((event) =>
    spreadsheetSafeRecord({
      time: formatAuditDate(event.createdAt),
      actorName: event.actorName ?? "",
      actorEmail: event.actorEmail ?? "",
      actorUserId: event.actorUserId,
      action: event.action,
      targetType: event.targetType,
      targetId: event.targetId ?? "",
      details: JSON.stringify(event.metadata),
    }),
  );
}

export function exportAdminAuditCsv(rows: Record<string, unknown>[]) {
  return rows.length === 0 ? "" : stringify(rows, { header: true });
}
