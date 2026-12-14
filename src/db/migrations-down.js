// Down steps, kept next to the migrations. Nothing runs them by itself: the tests apply them, and a rollback note points here.

// v37 (voice_words): nothing else references the table, so a rollback loses only the dictionary.
export const DOWN_37 = `
DROP INDEX idx_voice_words_source;
DROP TABLE voice_words;
DELETE FROM schema_migrations WHERE version = 37;
`;
