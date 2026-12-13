-- A row with deletion_requested_at is hidden, deactivated and locked until its projects, images and
-- history are gone; the row itself is the pending work, so a restart continues it.
-- fk_projects_owner stays without a cascade: PostgreSQL refuses to delete an account whose projects
-- still exist.
ALTER TABLE users
    ADD COLUMN deletion_requested_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN deletion_error VARCHAR(1000),
    ADD CONSTRAINT ck_users_deletion_state
        CHECK (deletion_requested_at IS NULL OR (NOT active AND role <> 'ADMIN'));
