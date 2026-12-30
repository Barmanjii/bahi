---
name: change-the-ledger-file
description: Change the SQLite schema in Bahi without breaking existing ledgers or backups. Use when adding or altering a table or column.
---

Users have ledger files made by earlier versions, and there is no other copy of them.

1. Edit `SCHEMA` in `server/db.ts`. It runs on every start, so it must be safe to run again.
2. `CREATE TABLE IF NOT EXISTS` does not alter an existing table. For a new column, raise `VERSION` and add an `ALTER TABLE` step that runs when `user_version` is lower.
3. Never drop or rewrite a user's rows in a migration.
4. Add new tables to `TABLES`, children before the tables they point at, so export and restore include them.
5. Make restore accept backups that lack the new field.
6. Test in `tests/api.test.ts`: open a file made with the old schema, and restore an old backup.
