-- Execution history projection and evidence retention metadata.
-- Retention deadlines are counted from released_at (only released executions are purged),
-- so purged_at markers record that an execution's rows for a category were actually expired,
-- distinguishing expired evidence from evidence that was never collected.
ALTER TABLE executions
    ADD COLUMN scenario_name VARCHAR(30),
    ADD COLUMN logs_purged_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN events_purged_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN metrics_purged_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN duration_seconds BIGINT GENERATED ALWAYS AS (
        CAST(FLOOR(EXTRACT(EPOCH FROM (released_at - created_at))) AS BIGINT)
    ) STORED;
