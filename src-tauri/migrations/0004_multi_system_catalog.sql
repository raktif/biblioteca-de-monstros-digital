-- no-transaction
PRAGMA foreign_keys = OFF;

DROP TRIGGER IF EXISTS trg_monster_document_matches_library_insert;
DROP TRIGGER IF EXISTS trg_monster_document_matches_library_update;

CREATE TABLE systems_new (
    code TEXT PRIMARY KEY NOT NULL,
    display_name TEXT NOT NULL,
    module_version TEXT NOT NULL,
    current_schema_key TEXT NOT NULL,
    current_schema_version INTEGER NOT NULL CHECK (current_schema_version >= 1),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    manifest_hash TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
);

INSERT INTO systems_new (
    code,
    display_name,
    module_version,
    current_schema_key,
    current_schema_version,
    enabled,
    manifest_hash,
    last_seen_at
)
SELECT
    code,
    display_name,
    '1.0.0',
    schema_key,
    schema_version,
    enabled,
    '0000000000000000000000000000000000000000000000000000000000000000',
    '1970-01-01T00:00:00Z'
FROM systems;

DROP TABLE systems;
ALTER TABLE systems_new RENAME TO systems;

CREATE TABLE system_schema_versions (
    system_code TEXT NOT NULL REFERENCES systems(code) ON DELETE RESTRICT,
    entity_kind TEXT NOT NULL CHECK (entity_kind = 'monster'),
    schema_key TEXT NOT NULL,
    schema_version INTEGER NOT NULL CHECK (schema_version >= 1),
    is_current INTEGER NOT NULL CHECK (is_current IN (0, 1)),
    PRIMARY KEY (system_code, entity_kind, schema_key, schema_version)
);

CREATE UNIQUE INDEX idx_system_schema_one_current
ON system_schema_versions(system_code, entity_kind)
WHERE is_current = 1;

INSERT INTO system_schema_versions (
    system_code,
    entity_kind,
    schema_key,
    schema_version,
    is_current
)
SELECT code, 'monster', current_schema_key, current_schema_version, 1
FROM systems;

CREATE TRIGGER trg_monster_document_matches_library_insert
BEFORE INSERT ON monsters
WHEN NOT EXISTS (
    SELECT 1
    FROM libraries l
    JOIN system_schema_versions ssv
      ON ssv.system_code = l.system_code
     AND ssv.entity_kind = 'monster'
    WHERE l.id = NEW.library_id
      AND l.system_code = json_extract(NEW.document_json, '$.systemCode')
      AND NEW.schema_key = json_extract(NEW.document_json, '$.schemaKey')
      AND NEW.schema_version = json_extract(NEW.document_json, '$.schemaVersion')
      AND ssv.schema_key = NEW.schema_key
      AND ssv.schema_version = NEW.schema_version
      AND NEW.id = json_extract(NEW.document_json, '$.id')
      AND NEW.library_id = json_extract(NEW.document_json, '$.libraryId')
      AND NEW.row_version = json_extract(NEW.document_json, '$.rowVersion')
      AND NEW.status = json_extract(NEW.document_json, '$.status')
)
BEGIN
    SELECT RAISE(ABORT, 'MONSTER_SYSTEM_MISMATCH');
END;

CREATE TRIGGER trg_monster_document_matches_library_update
BEFORE UPDATE OF id, library_id, schema_key, schema_version, status, row_version, document_json ON monsters
WHEN NOT EXISTS (
    SELECT 1
    FROM libraries l
    JOIN system_schema_versions ssv
      ON ssv.system_code = l.system_code
     AND ssv.entity_kind = 'monster'
    WHERE l.id = NEW.library_id
      AND l.system_code = json_extract(NEW.document_json, '$.systemCode')
      AND NEW.schema_key = json_extract(NEW.document_json, '$.schemaKey')
      AND NEW.schema_version = json_extract(NEW.document_json, '$.schemaVersion')
      AND ssv.schema_key = NEW.schema_key
      AND ssv.schema_version = NEW.schema_version
      AND NEW.id = json_extract(NEW.document_json, '$.id')
      AND NEW.library_id = json_extract(NEW.document_json, '$.libraryId')
      AND NEW.row_version = json_extract(NEW.document_json, '$.rowVersion')
      AND NEW.status = json_extract(NEW.document_json, '$.status')
)
BEGIN
    SELECT RAISE(ABORT, 'MONSTER_SYSTEM_MISMATCH');
END;

PRAGMA foreign_keys = ON;
