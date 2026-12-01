-- Converts each node's counters.series entries from a plain Prometheus metric string to a typed MetricSeries
-- object { "metric": "...", "kind": "COUNTER" } so counters and gauges share one representation.
UPDATE executions
SET plan = jsonb_set(plan, '{nodes}', COALESCE((
    SELECT jsonb_agg(
        CASE
            WHEN jsonb_typeof(node -> 'counters') = 'object'
                 AND jsonb_typeof(node -> 'counters' -> 'series') = 'object' THEN
                jsonb_set(node, '{counters,series}', COALESCE((
                    SELECT jsonb_object_agg(
                        entry.key,
                        CASE
                            WHEN jsonb_typeof(entry.value) = 'string' THEN
                                jsonb_build_object('metric', entry.value, 'kind', 'COUNTER')
                            ELSE
                                entry.value
                        END)
                    FROM jsonb_each(node -> 'counters' -> 'series') AS entry(key, value)), '{}'::JSONB))
            ELSE
                node
        END
        ORDER BY position)
    FROM jsonb_array_elements(plan -> 'nodes') WITH ORDINALITY AS nodes(node, position)), '[]'::JSONB))
WHERE plan ? 'nodes'
  AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(plan -> 'nodes') AS nodes(node)
      CROSS JOIN LATERAL jsonb_each(
          CASE
              WHEN jsonb_typeof(node -> 'counters') = 'object'
                   AND jsonb_typeof(node -> 'counters' -> 'series') = 'object'
              THEN node -> 'counters' -> 'series'
              ELSE '{}'::JSONB
          END) AS entry(key, value)
      WHERE jsonb_typeof(entry.value) = 'string'
  );
