-- Where the load stands on the canvas. Without a position it stands beside its target.
ALTER TABLE scenario_workload
    ADD COLUMN position_x DOUBLE PRECISION,
    ADD COLUMN position_y DOUBLE PRECISION,
    ADD CONSTRAINT ck_scenario_workload_position
        CHECK ((position_x IS NULL) = (position_y IS NULL));
