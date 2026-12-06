ALTER TABLE scenarios
    ADD CONSTRAINT uq_scenarios_project_id_id UNIQUE (project_id, id);

ALTER TABLE projects
    ADD COLUMN cover_scenario_id BIGINT,
    ADD COLUMN cover_image_key VARCHAR(255),
    ADD CONSTRAINT fk_projects_cover_scenario
        FOREIGN KEY (id, cover_scenario_id)
        REFERENCES scenarios (project_id, id),
    ADD CONSTRAINT ck_projects_cover_image_requires_scenario
        CHECK (cover_image_key IS NULL OR cover_scenario_id IS NOT NULL);

UPDATE projects p
SET cover_scenario_id = (
    SELECT s.id
    FROM scenarios s
    WHERE s.project_id = p.id
    ORDER BY s.created_at ASC, s.id ASC
    LIMIT 1
)
WHERE p.cover_scenario_id IS NULL;
