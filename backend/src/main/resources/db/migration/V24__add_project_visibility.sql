ALTER TABLE projects
    ADD COLUMN visibility VARCHAR(16) NOT NULL DEFAULT 'PRIVATE',
    ADD COLUMN published_at TIMESTAMP WITH TIME ZONE,
    ADD CONSTRAINT ck_projects_visibility
        CHECK (visibility IN ('PRIVATE', 'PUBLIC')),
    ADD CONSTRAINT ck_projects_published_at_matches_visibility
        CHECK ((visibility = 'PUBLIC') = (published_at IS NOT NULL));

CREATE INDEX ix_projects_public_published
    ON projects (published_at DESC, id DESC)
    WHERE visibility = 'PUBLIC';
