# Storage writes and recovery review

This guide describes the local notebook write boundaries. All examples and review
fixtures use synthetic records. It does not authorize deployment or access to an
existing user's notebook.

## Choose the owner of a write

| User action | Database entry point | Intended write |
| --- | --- | --- |
| Save editor, move to Trash, restore from Trash | `writeIfCurrent(row, expected)` | One record, only if its current saved snapshot matches the expected record. New editor records use expected `null`. |
| Mark assistant entries seen | `markAssistantSeen(ids)` | Read current known selected records and clear only their `assistantNew` flag. Preserve newer edits, Trash, timestamps, and entries delivered after the view loaded. |
| Commit reviewed import | `writeReviewedImport(rows, notes)` | Existing identity deduplication, records and category-note alias copies in one transaction. |
| Receive assistant delivery | `mergeDelivery(id, rows)` | Records and receipt together; repeat delivery IDs do not duplicate records. |
| Native JSON transfer | `restoreNotebook(packet)` | Non-destructive merge; conflicting saved versions retained under repeatable alternate IDs. |
| Automatic-backup recovery | `restoreNotebookVersion(packet)` | Replace covered notebook/category data; retain device connection settings and local receipt union. |
| Explicit setting or category note | `setting(key, value)` | One setting; do not use record writes for settings. |
| Map/Michelin selection | `updateLocation`, `updateMichelin` | Dedicated field updates using current saved record. |

`write(rows, notes)` remains a general low-level entry point for existing tools
and tests. Do not use a stale UI row with it for a field-only action. App UI
acknowledgement now uses the dedicated flag helper instead of importing `write`.
Do not remove exports merely because the main app no longer imports them.

Read/compare/write operations belong to one IndexedDB readwrite transaction.
Keep unrelated asynchronous work outside transaction callbacks. The existing
`commitRows` wrappers expose regular, reviewed-import and snapshot-checked modes;
avoid adding flag combinations without a caller and a regression demonstrating
its intended policy.

## Error states

- A stale editor keeps its unsaved draft open. Close/reopen the latest record to
  review before trying again; do not auto-merge fields.
- A conflicting delete keeps confirmation open, refreshes the underlying list,
  and asks the user to cancel and review.
- A conflicting Trash restore refreshes Trash and places an alert inside that
  dialog. The newer record remains unchanged.
- A failed acknowledgement transaction changes neither records nor badges. The
  normal status reports the failure; retry after the temporary problem clears.
  If acknowledgement commits but list refresh fails, report that entries were
  marked as seen and ask for reload; do not describe the saved write as failed.
- Current automatic-backup files verify their raw payload digest before adapter
  normalization or confirmation. File-choice tokens discard obsolete pre-apply
  reads/errors; they do not cancel an accepted notebook write.
- If notebook restore succeeds and subsequent external backup metadata fails,
  retain explicit restore success and report the external follow-up separately.

## Review-only rollback procedure

1. Create an isolated review branch from the current proposed PR head. Revert the
   complete commit being rolled back, including app callers and database exports
   together. Do not reset main or remove a database/object store.
2. If preparing a later app-shell release, choose a new shell cache version rather
   than reusing an earlier published version. Keep scope-prefixed cache ownership
   and open-form update deferral. Code rollback is separate from notebook restore.
3. Build and validate with `npm run build:pages` and `npm run validate`. Run
   `npm test`, `npm run test:dom`, and browser tests for the reverted path. For
   acknowledgement use `npm run test:mark-seen:browser`; for record conflicts use
   `test:editor:browser`, `test:delete:browser`, and `test:trash:browser`.
4. Exercise populated synthetic data and offline update checks before proposing
   the rollback. Review the diff for unchanged data formats, receipt handling and
   device-only settings. Publish only through the authorized PR process.

Do not clear IndexedDB or delete backups to roll back code. Do not reinterpret a
native merge backup as an automatic replacement backup. No rollback, deployment
or live notebook operation was performed while writing this guide.
