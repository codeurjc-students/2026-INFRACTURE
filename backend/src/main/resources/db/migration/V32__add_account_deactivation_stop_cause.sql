ALTER TABLE executions
    DROP CONSTRAINT ck_executions_stop_cause,
    ADD CONSTRAINT ck_executions_stop_cause
        CHECK (stop_cause IN ('STOP_REQUESTED', 'TIME_LIMIT', 'ACCOUNT_DEACTIVATED', 'FAILURE', 'INTERRUPTION'));
