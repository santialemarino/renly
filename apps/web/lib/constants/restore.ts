// Largest backup file the restore accepts. The API holds the same number (MAX_RESTORE_FILE_BYTES in
// app/middleware.py), and `serverActions.bodySizeLimit` in next.config.js has to stay above it;
// restore-size-limit.cross-app.test.ts checks both.
export const MAX_RESTORE_FILE_MIB = 8;
export const MAX_RESTORE_FILE_BYTES = MAX_RESTORE_FILE_MIB * 1024 * 1024;
