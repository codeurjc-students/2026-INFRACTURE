ALTER TABLE users
    ADD COLUMN bio VARCHAR(160),
    ADD CONSTRAINT ck_users_bio_not_blank CHECK (bio IS NULL OR LENGTH(TRIM(bio)) > 0);

-- The place of a project among those its owner shows first. The index leaves room for three per account.
ALTER TABLE projects
    ADD COLUMN pinned_position INTEGER,
    ADD CONSTRAINT ck_projects_pinned_position CHECK (pinned_position BETWEEN 1 AND 3);

CREATE UNIQUE INDEX uk_projects_owner_pinned_position
    ON projects (owner_id, pinned_position)
    WHERE pinned_position IS NOT NULL;
