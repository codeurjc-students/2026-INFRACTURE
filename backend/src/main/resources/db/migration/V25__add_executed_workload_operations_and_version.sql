-- Snapshot the workload contract version and store optional per-operation aggregates.
ALTER TABLE executed_workloads
    ADD COLUMN contract_version INTEGER,
    ADD COLUMN operation_summaries JSONB;

UPDATE executed_workloads
SET contract_version = 1
WHERE contract_version IS NULL;

ALTER TABLE executed_workloads
    ALTER COLUMN contract_version SET NOT NULL,
    ADD CONSTRAINT ck_executed_workloads_contract_version_positive
        CHECK (contract_version >= 1),
    ADD CONSTRAINT ck_executed_workloads_operations_object
        CHECK (operation_summaries IS NULL OR jsonb_typeof(operation_summaries) = 'object');
