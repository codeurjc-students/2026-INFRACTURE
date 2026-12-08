-- Adds LOAD_BALANCER as the sixth component type in the editable tables (executed_components dropped its
-- type CHECK in V21) and registers its system template in the catalogue.
ALTER TABLE components
    DROP CONSTRAINT ck_components_type,
    ADD CONSTRAINT ck_components_type
        CHECK (
            type IN (
                'HTTP_SERVICE',
                'WORKER',
                'POSTGRESQL',
                'REDIS',
                'RABBITMQ',
                'LOAD_BALANCER'
            )
        );

ALTER TABLE component_template
    DROP CONSTRAINT ck_component_template_type,
    ADD CONSTRAINT ck_component_template_type
        CHECK (
            type IN (
                'HTTP_SERVICE',
                'WORKER',
                'POSTGRESQL',
                'REDIS',
                'RABBITMQ',
                'LOAD_BALANCER'
            )
        );

INSERT INTO component_template (template_key, name, type, enabled, initial_configuration)
VALUES (
    'load-balancer',
    'Load Balancer',
    'LOAD_BALANCER',
    TRUE,
    '{"profile": "ROUND_ROBIN", "parameters": {"healthCheckIntervalMs": 2000, "unhealthyThreshold": 2, "healthyThreshold": 2}}'::jsonb
)
ON CONFLICT (template_key) DO NOTHING;
