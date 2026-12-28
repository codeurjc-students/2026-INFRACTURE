ALTER TABLE users
    ADD COLUMN email_verified_at TIMESTAMP WITH TIME ZONE;

UPDATE users
   SET email_verified_at = created_at
 WHERE email_verified_at IS NULL;

CREATE TABLE account_verification_codes (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose VARCHAR(32) NOT NULL,
    target_email VARCHAR(254) NOT NULL,
    code_hash VARCHAR(255) NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    consumed_at TIMESTAMP WITH TIME ZONE,
    cancelled_at TIMESTAMP WITH TIME ZONE
);

CREATE UNIQUE INDEX uk_account_verification_codes_active
    ON account_verification_codes (user_id, purpose)
    WHERE consumed_at IS NULL AND cancelled_at IS NULL;

CREATE INDEX idx_account_verification_codes_user_purpose_created
    ON account_verification_codes (user_id, purpose, created_at DESC);

CREATE TABLE account_code_states (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose VARCHAR(32) NOT NULL,
    accumulated_failures INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (user_id, purpose)
);
