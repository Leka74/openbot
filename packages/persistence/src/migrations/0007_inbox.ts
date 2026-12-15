/**
 * Pending cards: what waits on the owner is read on every sidebar summary and, for "Needs you", across
 * every chat. A partial index keeps both to the few pending cards instead of a chat's whole transcript.
 */
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`CREATE INDEX entries_pending_cards ON entries (conversation_id, created_at, id)
    WHERE kind = 'card' AND json_extract(payload_json, '$.state.status') = 'pending'`
})
