/** `InboxRepo` over SQLite. */
import { InboxRepo } from "@openbot/core"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { repoOp } from "../codec.ts"

export const makeSqlInboxRepo = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  return InboxRepo.of({
    dismiss: (itemId, at) =>
      sql`INSERT INTO inbox_dismissals (item_id, dismissed_at) VALUES (${itemId}, ${at})
        ON CONFLICT (item_id) DO NOTHING`.pipe(Effect.asVoid, repoOp("InboxRepo.dismiss")),
    dismissed: (itemIds) =>
      itemIds.length === 0
        ? Effect.succeed(new Set<string>())
        : sql<{ readonly item_id: string }>`SELECT item_id FROM inbox_dismissals
            WHERE ${sql.in("item_id", itemIds)}`.pipe(
            Effect.map((rows) => new Set(rows.map((row) => row.item_id))),
            repoOp("InboxRepo.dismissed"),
          ),
    forget: (itemIds) =>
      itemIds.length === 0
        ? Effect.void
        : sql`DELETE FROM inbox_dismissals WHERE ${sql.in("item_id", itemIds)}`.pipe(
            Effect.asVoid,
            repoOp("InboxRepo.forget"),
          ),
  })
})
