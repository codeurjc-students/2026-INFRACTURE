-- Adds the new parameters to templates and saved scenarios. In ||, the right side wins, so stored values are kept.
-- executed_components is history, so it stays as it was.
UPDATE component_template
SET initial_configuration = jsonb_set(
    initial_configuration,
    '{parameters}',
    '{"responseDelayMs": 0, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}'::jsonb
        || CASE initial_configuration ->> 'profile'
            WHEN 'CACHE_ASIDE' THEN '{"cacheTtlSeconds": 60}'::jsonb
            WHEN 'DOWNSTREAM_HTTP' THEN '{"downstreamTimeoutMs": 3000}'::jsonb
            ELSE '{}'::jsonb
        END
        || COALESCE(initial_configuration -> 'parameters', '{}'::jsonb),
    true
)
WHERE type = 'HTTP_SERVICE'
  AND initial_configuration ->> 'profile' IN (
      'STATELESS', 'DATABASE_CRUD', 'CACHE_ASIDE', 'QUEUE_PRODUCER', 'DOWNSTREAM_HTTP'
  )
  AND jsonb_typeof(COALESCE(initial_configuration -> 'parameters', '{}'::jsonb)) = 'object';

UPDATE components
SET parameters =
    '{"responseDelayMs": 0, "responseJitterMs": 0, "maxConcurrentRequests": 20, "errorRatePercent": 0}'::jsonb
        || CASE profile
            WHEN 'CACHE_ASIDE' THEN '{"cacheTtlSeconds": 60}'::jsonb
            WHEN 'DOWNSTREAM_HTTP' THEN '{"downstreamTimeoutMs": 3000}'::jsonb
            ELSE '{}'::jsonb
        END
        || parameters
WHERE type = 'HTTP_SERVICE'
  AND profile IN ('STATELESS', 'DATABASE_CRUD', 'CACHE_ASIDE', 'QUEUE_PRODUCER', 'DOWNSTREAM_HTTP')
  AND jsonb_typeof(parameters) = 'object';

UPDATE component_template
SET initial_configuration = jsonb_set(
    initial_configuration,
    '{parameters}',
    '{"concurrency": 1}'::jsonb || COALESCE(initial_configuration -> 'parameters', '{}'::jsonb),
    true
)
WHERE type = 'WORKER'
  AND initial_configuration ->> 'profile' = 'CONSUMER'
  AND jsonb_typeof(COALESCE(initial_configuration -> 'parameters', '{}'::jsonb)) = 'object';

UPDATE components
SET parameters = '{"concurrency": 1}'::jsonb || parameters
WHERE type = 'WORKER'
  AND profile = 'CONSUMER'
  AND jsonb_typeof(parameters) = 'object';

UPDATE component_template
SET initial_configuration = jsonb_set(
    initial_configuration,
    '{parameters}',
    '{"queryDelayMs": 0}'::jsonb || COALESCE(initial_configuration -> 'parameters', '{}'::jsonb),
    true
)
WHERE type = 'POSTGRESQL'
  AND initial_configuration ->> 'profile' = 'DEFAULT'
  AND jsonb_typeof(COALESCE(initial_configuration -> 'parameters', '{}'::jsonb)) = 'object';

UPDATE components
SET parameters = '{"queryDelayMs": 0}'::jsonb || parameters
WHERE type = 'POSTGRESQL'
  AND profile = 'DEFAULT'
  AND jsonb_typeof(parameters) = 'object';
