// Down steps, kept next to the migrations. Nothing runs them by itself: the tests apply them, and a rollback note points here.

// v37 (voice_words): nothing else references the table, so a rollback loses only the dictionary.
export const DOWN_37 = `
DROP INDEX idx_voice_words_source;
DROP TABLE voice_words;
DELETE FROM schema_migrations WHERE version = 37;
`;

// v38 (indexes only): a rollback loses no data, the statements only get slower again.
export const DOWN_38 = `
DROP INDEX IF EXISTS idx_jobs_type_status;
DROP INDEX IF EXISTS idx_jobs_status_finished;
DROP INDEX IF EXISTS idx_jobs_status_updated;
DROP INDEX IF EXISTS idx_qc_version;
DROP INDEX IF EXISTS idx_qc_result;
DROP INDEX IF EXISTS idx_topics_big_story;
DELETE FROM schema_migrations WHERE version = 38;
`;

// v39 (indexes only): a rollback loses no data.
export const DOWN_39 = `
DROP INDEX IF EXISTS idx_jobs_created;
DROP INDEX IF EXISTS idx_evidence_recent;
DELETE FROM schema_migrations WHERE version = 39;
`;

// v40 (word_fixes): nothing else references the table, so a rollback loses only the words he taught.
export const DOWN_40 = `
DROP INDEX IF EXISTS idx_word_fixes_pair;
DROP INDEX IF EXISTS idx_word_fixes_video;
DROP TABLE IF EXISTS word_fixes;
DELETE FROM schema_migrations WHERE version = 40;
`;

// v41 (data only): a stored 3 goes back to 2. Whether it was 1, 2 or 3 before is not kept.
export const DOWN_41 = `
UPDATE settings SET value_json = json_set(value_json, '$.ui.version', 2)
WHERE key = 'app' AND CASE WHEN json_valid(value_json) THEN json_extract(value_json, '$.ui.version') END = 3;
DELETE FROM schema_migrations WHERE version = 41;
`;

// v42 (two columns of tool_calls): a rollback loses only the stored reasons of failed AI calls.
export const DOWN_42 = `
ALTER TABLE tool_calls DROP COLUMN fail_class;
ALTER TABLE tool_calls DROP COLUMN http_status;
DELETE FROM schema_migrations WHERE version = 42;
`;
