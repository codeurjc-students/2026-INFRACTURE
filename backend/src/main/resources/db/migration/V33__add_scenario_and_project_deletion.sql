-- A row with deletion_requested_at is hidden and locked until its experiment, images and history are gone;
-- the row itself is the pending work, so a restart continues it.
-- fk_executions_scenario stays without a cascade: PostgreSQL refuses to delete a scenario whose execution
-- is not released yet.
ALTER TABLE projects
    ADD COLUMN deletion_requested_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE scenarios
    ADD COLUMN deletion_requested_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN deletion_error VARCHAR(1000),
    -- The cover image to remove from the storage before the row goes.
    ADD COLUMN retired_cover_key VARCHAR(255);
