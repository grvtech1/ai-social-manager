// Down steps, kept next to the migrations. Nothing runs them by itself: the tests apply them, and a rollback note points here.

// v37 (voice_words): nothing else references the table, so a rollback loses only the dictionary.
export const DOWN_37 = `
DROP INDEX idx_voice_words_source;
DROP TABLE voice_words;
DELETE FROM schema_migrations WHERE version = 37;
`;

// v38 (indexes only): a rollback loses no data, the statements only get slower again.
export const DOWN_38 = `
DROP INDEX idx_jobs_type_status;
DROP INDEX idx_jobs_status_finished;
DROP INDEX idx_jobs_status_updated;
DROP INDEX idx_qc_version;
DROP INDEX idx_qc_result;
DROP INDEX idx_topics_big_story;
DELETE FROM schema_migrations WHERE version = 38;
`;
