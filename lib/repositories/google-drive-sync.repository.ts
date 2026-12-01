import { supabase } from "../supabase/server.ts";

interface GoogleDriveSyncState {
  root_google_drive_folder_id: string;
  page_token: string | null;
}

export async function getGoogleDriveSyncState(rootId: string) {
  const { data, error } = await supabase
    .from("google_drive_sync_state")
    .select("root_google_drive_folder_id,page_token")
    .eq("root_google_drive_folder_id", rootId)
    .maybeSingle();

  if (error) throw error;
  return data as GoogleDriveSyncState | null;
}

export async function claimGoogleDriveSync(rootId: string, leaseId: string) {
  const { data, error } = await supabase.rpc("claim_google_drive_sync", {
    target_root_id: rootId,
    target_lease_id: leaseId,
    lease_seconds: 120,
  });
  if (error) throw error;
  const row = Array.isArray(data)
    ? (data[0] as { claimed?: unknown; page_token?: unknown } | undefined)
    : undefined;
  if (!row) return { claimed: false, pageToken: null };
  return {
    claimed: row.claimed === true,
    pageToken: typeof row.page_token === "string" ? row.page_token : null,
  };
}

export async function advanceGoogleDriveSync(
  rootId: string,
  leaseId: string,
  expectedToken: string | null,
  nextToken: string,
) {
  const { data, error } = await supabase.rpc("advance_google_drive_sync", {
    target_root_id: rootId,
    target_lease_id: leaseId,
    expected_page_token: expectedToken,
    next_page_token: nextToken,
    lease_seconds: 120,
  });
  if (error) throw error;
  if (data !== true) {
    throw new Error(
      "The Google Drive sync lease or cursor changed unexpectedly.",
    );
  }
}

export async function renewGoogleDriveSync(rootId: string, leaseId: string) {
  const { data, error } = await supabase.rpc("renew_google_drive_sync", {
    target_root_id: rootId,
    target_lease_id: leaseId,
    lease_seconds: 120,
  });
  if (error) throw error;
  if (data !== true) {
    throw new Error("The Google Drive sync lease could not be renewed.");
  }
}

export async function releaseGoogleDriveSync(rootId: string, leaseId: string) {
  const { data, error } = await supabase.rpc("release_google_drive_sync", {
    target_root_id: rootId,
    target_lease_id: leaseId,
  });
  if (error) throw error;
  if (data !== true) {
    throw new Error("The Google Drive sync lease could not be released.");
  }
}
