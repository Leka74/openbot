/**
 * The inbox ("Needs you"):
 * - pending cards are read on every sidebar summary and, for the inbox, across every chat; a partial
 *   index keeps both to the few pending cards instead of a chat's whole transcript;
 * - `inbox_dismissals` keeps the items the owner marked done, so they stay off the list after a
 *   reload and on every device. A dismissal goes once its item no longer waits.
 */
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`CREATE INDEX entries_pending_cards ON entries (conversation_id, created_at, id)
    WHERE kind = 'card' AND json_extract(payload_json, '$.state.status') = 'pending'`
  yield* sql`CREATE TABLE inbox_dismissals (
    item_id TEXT PRIMARY KEY NOT NULL,
    dismissed_at INTEGER NOT NULL
  )`
})
