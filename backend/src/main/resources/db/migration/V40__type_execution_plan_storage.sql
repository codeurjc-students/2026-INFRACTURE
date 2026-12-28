-- Converts each node's container.storage string paths from 0.1 plans into typed Storage objects
-- { "path": "...", "kind": "EPHEMERAL" }, preserving that 0.1 executions stored data in memory.
UPDATE executions
SET plan = jsonb_set(plan, '{nodes}', COALESCE((
    SELECT jsonb_agg(
        CASE
            WHEN jsonb_typeof(node -> 'container') = 'object'
                 AND jsonb_typeof(node -> 'container' -> 'storage') = 'array' THEN
                jsonb_set(node, '{container,storage}', COALESCE((
                    SELECT jsonb_agg(
                        CASE
                            WHEN jsonb_typeof(entry) = 'string' THEN
                                jsonb_build_object('path', entry, 'kind', 'EPHEMERAL')
                            ELSE
                                entry
                        END
                        ORDER BY entry_position)
                    FROM jsonb_array_elements(node -> 'container' -> 'storage')
                        WITH ORDINALITY AS entries(entry, entry_position)), '[]'::JSONB))
            ELSE
                node
        END
        ORDER BY node_position)
    FROM jsonb_array_elements(plan -> 'nodes') WITH ORDINALITY AS nodes(node, node_position)), '[]'::JSONB))
WHERE plan ? 'nodes'
  AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(plan -> 'nodes') AS nodes(node)
      CROSS JOIN LATERAL jsonb_array_elements(
          CASE
              WHEN jsonb_typeof(node -> 'container') = 'object'
                   AND jsonb_typeof(node -> 'container' -> 'storage') = 'array'
              THEN node -> 'container' -> 'storage'
              ELSE '[]'::JSONB
          END) AS entries(entry)
      WHERE jsonb_typeof(entry) = 'string'
  );
