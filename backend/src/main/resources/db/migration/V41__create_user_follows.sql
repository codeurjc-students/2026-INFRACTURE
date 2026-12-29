ALTER TABLE users
    ADD COLUMN follow_lists_public BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE user_follows (
    follower_id BIGINT NOT NULL,
    followed_id BIGINT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,

    CONSTRAINT pk_user_follows
        PRIMARY KEY (follower_id, followed_id),

    CONSTRAINT ck_user_follows_not_self
        CHECK (follower_id <> followed_id),

    CONSTRAINT fk_user_follows_follower
        FOREIGN KEY (follower_id) REFERENCES users (id) ON DELETE CASCADE,

    CONSTRAINT fk_user_follows_followed
        FOREIGN KEY (followed_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_user_follows_followed
    ON user_follows (followed_id);
