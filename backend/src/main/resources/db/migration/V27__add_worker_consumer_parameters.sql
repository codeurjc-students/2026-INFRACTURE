-- Backfill required CONSUMER parameters on WORKER templates and saved scenario components.
-- Existing user-defined parameter values take precedence; historical executed_components stay immutable.
UPDATE component_template
SET initial_configuration = jsonb_set(
    initial_configuration,
    '{parameters}',
    '{"processingMs": 100, "failurePercent": 0, "maxAttempts": 3}'::jsonb
        || COALESCE(initial_configuration -> 'parameters', '{}'::jsonb),
    true
)
WHERE type = 'WORKER'
  AND initial_configuration ->> 'profile' = 'CONSUMER'
  AND jsonb_typeof(COALESCE(initial_configuration -> 'parameters', '{}'::jsonb)) = 'object';

UPDATE components
SET parameters = '{"processingMs": 100, "failurePercent": 0, "maxAttempts": 3}'::jsonb || parameters
WHERE type = 'WORKER'
  AND profile = 'CONSUMER'
  AND jsonb_typeof(parameters) = 'object';
