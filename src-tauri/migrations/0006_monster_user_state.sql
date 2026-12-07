CREATE TABLE monster_user_state (
    monster_id TEXT PRIMARY KEY NOT NULL
        REFERENCES monsters(id) ON DELETE CASCADE,
    favorite INTEGER NOT NULL DEFAULT 0
        CHECK (favorite IN (0, 1))
);
