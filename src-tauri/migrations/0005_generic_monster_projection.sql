CREATE TABLE monster_index (
    monster_id TEXT PRIMARY KEY NOT NULL REFERENCES monsters(id) ON DELETE CASCADE,
    secondary_label TEXT,
    search_text TEXT NOT NULL
);

CREATE TABLE monster_facets (
    monster_id TEXT NOT NULL REFERENCES monsters(id) ON DELETE CASCADE,
    facet_key TEXT NOT NULL,
    facet_value TEXT NOT NULL,
    PRIMARY KEY (monster_id, facet_key, facet_value)
);

CREATE INDEX idx_monster_facets_lookup
ON monster_facets(facet_key, facet_value, monster_id);
