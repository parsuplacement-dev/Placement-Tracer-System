-- Run after migrations against a disposable database. All fixtures roll back.
BEGIN;

-- Simulate an audit failure to verify that response persistence is atomic.
CREATE FUNCTION reject_test_response_audit() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.actor_user_id = '__save_test_audit_failure' THEN
        RAISE EXCEPTION 'TEST_AUDIT_FAILURE';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER reject_test_response_audit BEFORE INSERT ON security_audit_events
FOR EACH ROW EXECUTE FUNCTION reject_test_response_audit();

DO $$
DECLARE
    test_form UUID;
    test_version UUID;
    test_study UUID;
    saved JSONB;
    response_id TEXT;
    version_at TIMESTAMPTZ;
    caught BOOLEAN := FALSE;
BEGIN
    INSERT INTO form_definitions (slug, title) VALUES ('response-save-regression', 'Save regression') RETURNING id INTO test_form;
    INSERT INTO form_versions (form_id, version, definition) VALUES (test_form, 1, '{}') RETURNING id INTO test_version;
    INSERT INTO study_periods (form_id, form_version_id, academic_year, title, opens_at, closes_at, lifecycle_status)
    VALUES (test_form, test_version, '2098-2099', 'Save regression', NOW(), NOW() + INTERVAL '1 year', 'open')
    RETURNING id INTO test_study;
    INSERT INTO auth_accounts (id, name, email) VALUES
        ('__save_test', 'Test Alumni', 'save-test@example.test'),
        ('__save_test_audit_failure', 'Test Audit Failure', 'audit-failure@example.test');

    saved := save_alumni_response_with_audit(test_study, '__save_test', 'draft', '{"firstName":"Test"}', NULL);
    response_id := saved->'response'->>'id';
    version_at := (saved->'response'->>'updated_at')::TIMESTAMPTZ;
    ASSERT saved->'response'->>'status' = 'draft', 'draft must be persisted';
    ASSERT (saved->>'shouldOrganize')::BOOLEAN, 'new response must schedule organization';
    ASSERT (SELECT COUNT(*) FROM security_audit_events WHERE target_id = response_id AND action = 'response.saved') = 1,
           'each save must create exactly one audit event';
    ASSERT (SELECT actor_name = 'Test Alumni' AND actor_email = 'save-test@example.test'
            AND metadata->>'status' = 'draft' FROM security_audit_events WHERE target_id = response_id),
           'audit must contain canonical actor identity and saved status';

    saved := save_alumni_response_with_audit(test_study, '__save_test', 'submitted', '{"firstName":"Test"}', version_at);
    ASSERT saved->'response'->>'id' = response_id AND saved->'response'->>'status' = 'submitted', 'submit must update the same draft';
    ASSERT NOT (saved->>'shouldOrganize')::BOOLEAN, 'unchanged identity must not request Drive organization';
    ASSERT (SELECT COUNT(*) FROM security_audit_events WHERE target_id = response_id) = 2, 'submission must be audited once';

    BEGIN
        PERFORM save_alumni_response_with_audit(test_study, '__save_test', 'draft', '{}', version_at - INTERVAL '1 day');
    EXCEPTION WHEN serialization_failure THEN caught := TRUE;
    END;
    ASSERT caught, 'stale edits must be rejected';
    ASSERT (SELECT status = 'submitted' FROM form_responses WHERE id::TEXT = response_id), 'stale edit must not overwrite submission';
    ASSERT (SELECT COUNT(*) FROM security_audit_events WHERE target_id = response_id) = 2, 'rejected saves must not create audit events';

    caught := FALSE;
    BEGIN
        PERFORM save_alumni_response_with_audit(test_study, '__save_test_audit_failure', 'draft', '{}', NULL);
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM = 'TEST_AUDIT_FAILURE' THEN caught := TRUE; ELSE RAISE; END IF;
    END;
    ASSERT caught, 'audit failure must propagate';
    ASSERT NOT EXISTS (SELECT FROM form_responses WHERE user_id = '__save_test_audit_failure'),
           'audit failure must roll back the response write';

    UPDATE auth_accounts SET enabled = FALSE WHERE id = '__save_test';
    caught := FALSE;
    BEGIN
        PERFORM save_alumni_response_with_audit(test_study, '__save_test', 'draft', '{}', NULL);
    EXCEPTION WHEN insufficient_privilege THEN caught := TRUE;
    END;
    ASSERT caught, 'disabled accounts must not write';
    UPDATE auth_accounts SET enabled = TRUE, role = 'admin' WHERE id = '__save_test';
    caught := FALSE;
    BEGIN
        PERFORM save_alumni_response_with_audit(test_study, '__save_test', 'draft', '{}', NULL);
    EXCEPTION WHEN insufficient_privilege THEN caught := TRUE;
    END;
    ASSERT caught, 'non-alumni accounts must not write alumni responses';

    ASSERT NOT has_function_privilege('anon', 'save_alumni_response_with_audit(uuid,text,text,jsonb,timestamptz)', 'EXECUTE'), 'anonymous execution denied';
    ASSERT NOT has_function_privilege('authenticated', 'save_alumni_response_with_audit(uuid,text,text,jsonb,timestamptz)', 'EXECUTE'), 'client execution denied';
    ASSERT has_function_privilege('service_role', 'save_alumni_response_with_audit(uuid,text,text,jsonb,timestamptz)', 'EXECUTE'), 'server execution allowed';
END;
$$;

ROLLBACK;
