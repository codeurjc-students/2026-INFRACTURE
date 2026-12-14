-- Remembers which examples were already loaded, so a restart never repeats or overwrites them. The examples
-- themselves are loaded by the application, never by a migration. resource_id has no foreign key on purpose:
-- the record must outlive the account or project, or a deleted example would come back.
CREATE TABLE example_records (
    example_key VARCHAR(100) NOT NULL,
    account_key VARCHAR(50) NOT NULL,
    resource_id BIGINT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,

    CONSTRAINT pk_example_records
        PRIMARY KEY (example_key)
);
