-- Keep response persistence and its audit record in one transaction/request.
-- A separate best-effort HTTP audit insert used to delay save confirmation
-- by up to the full database request timeout, even after the response was saved.
CREATE OR REPLACE FUNCTION save_alumni_response_with_audit(
    target_study_period_id UUID,
    target_user_id TEXT,
    next_status TEXT,
    next_answers JSONB,
    expected_content_updated_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    actor auth_accounts%ROWTYPE;
    result JSONB;
BEGIN
    SELECT * INTO actor FROM auth_accounts
    WHERE id = target_user_id AND enabled AND role = 'alumni';
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'ALUMNI_ACCOUNT_REQUIRED';
    END IF;

    result := save_alumni_form_response(
        target_study_period_id, target_user_id, next_status,
        next_answers, expected_content_updated_at
    );

    INSERT INTO security_audit_events (
        actor_user_id, actor_name, actor_email, action,
        target_type, target_id, metadata
    ) VALUES (
        actor.id, actor.name, actor.email, 'response.saved',
        'form_response', result->'response'->>'id',
        jsonb_build_object('studyPeriodId', target_study_period_id, 'status', next_status)
    );

    RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION save_alumni_response_with_audit(UUID, TEXT, TEXT, JSONB, TIMESTAMPTZ)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION save_alumni_response_with_audit(UUID, TEXT, TEXT, JSONB, TIMESTAMPTZ)
TO service_role;

NOTIFY pgrst, 'reload schema';
