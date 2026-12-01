CREATE TABLE google_drive_sync_state (
    root_google_drive_folder_id TEXT PRIMARY KEY,
    page_token TEXT,
    lease_id UUID,
    lease_expires_at TIMESTAMPTZ,
    last_synced_at TIMESTAMPTZ,
    CHECK ((lease_id IS NULL) = (lease_expires_at IS NULL))
);

ALTER TABLE google_drive_sync_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE google_drive_sync_state FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE google_drive_sync_state TO service_role;

CREATE OR REPLACE FUNCTION claim_google_drive_sync(
    target_root_id TEXT,
    target_lease_id UUID,
    lease_seconds INTEGER DEFAULT 120
)
RETURNS TABLE (claimed BOOLEAN, page_token TEXT)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN QUERY
    INSERT INTO google_drive_sync_state (
        root_google_drive_folder_id,
        lease_id,
        lease_expires_at
    )
    VALUES (
        target_root_id,
        target_lease_id,
        NOW() + make_interval(secs => GREATEST(15, LEAST(COALESCE(lease_seconds, 120), 600)))
    )
    ON CONFLICT (root_google_drive_folder_id) DO UPDATE
    SET lease_id = EXCLUDED.lease_id,
        lease_expires_at = EXCLUDED.lease_expires_at
    WHERE google_drive_sync_state.lease_expires_at IS NULL
       OR google_drive_sync_state.lease_expires_at <= NOW()
    RETURNING TRUE, google_drive_sync_state.page_token;
END;
$$;

CREATE OR REPLACE FUNCTION advance_google_drive_sync(
    target_root_id TEXT,
    target_lease_id UUID,
    expected_page_token TEXT,
    next_page_token TEXT,
    lease_seconds INTEGER DEFAULT 120
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    advanced BOOLEAN := FALSE;
BEGIN
    UPDATE google_drive_sync_state
    SET page_token = next_page_token,
        last_synced_at = NOW(),
        lease_expires_at = NOW() + make_interval(secs => GREATEST(15, LEAST(COALESCE(lease_seconds, 120), 600)))
    WHERE root_google_drive_folder_id = target_root_id
      AND lease_id = target_lease_id
      AND page_token IS NOT DISTINCT FROM expected_page_token
    RETURNING TRUE INTO advanced;

    RETURN COALESCE(advanced, FALSE);
END;
$$;

CREATE OR REPLACE FUNCTION renew_google_drive_sync(
    target_root_id TEXT,
    target_lease_id UUID,
    lease_seconds INTEGER DEFAULT 120
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    renewed BOOLEAN := FALSE;
BEGIN
    UPDATE google_drive_sync_state
    SET lease_expires_at = NOW() + make_interval(secs => GREATEST(15, LEAST(COALESCE(lease_seconds, 120), 600)))
    WHERE root_google_drive_folder_id = target_root_id
      AND lease_id = target_lease_id
    RETURNING TRUE INTO renewed;

    RETURN COALESCE(renewed, FALSE);
END;
$$;

CREATE OR REPLACE FUNCTION release_google_drive_sync(
    target_root_id TEXT,
    target_lease_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    released BOOLEAN := FALSE;
BEGIN
    UPDATE google_drive_sync_state
    SET lease_id = NULL,
        lease_expires_at = NULL
    WHERE root_google_drive_folder_id = target_root_id
      AND lease_id = target_lease_id
    RETURNING TRUE INTO released;

    RETURN COALESCE(released, FALSE);
END;
$$;

REVOKE ALL ON FUNCTION claim_google_drive_sync(TEXT, UUID, INTEGER)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION advance_google_drive_sync(TEXT, UUID, TEXT, TEXT, INTEGER)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION renew_google_drive_sync(TEXT, UUID, INTEGER)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION release_google_drive_sync(TEXT, UUID)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION claim_google_drive_sync(TEXT, UUID, INTEGER)
TO service_role;
GRANT EXECUTE ON FUNCTION advance_google_drive_sync(TEXT, UUID, TEXT, TEXT, INTEGER)
TO service_role;
GRANT EXECUTE ON FUNCTION renew_google_drive_sync(TEXT, UUID, INTEGER)
TO service_role;
GRANT EXECUTE ON FUNCTION release_google_drive_sync(TEXT, UUID)
TO service_role;
