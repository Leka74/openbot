/**
 * Inbox items from what the brain already keeps: a card is an item while it is pending and so is its
 * request, if it has one. Dismissed items (the owner marked them done) stay off the list.
 */
import type { ConversationId, InboxItem, TranscriptEntry } from "@openbot/contracts"
import { Effect, Option } from "effect"
import { EntryRepo, InboxRepo, RequestRepo } from "../../../ports/repos.ts"
import { cardRequestId, orDie } from "./util.ts"

/** A card that waits on the owner. */
export const isPendingCard = (entry: TranscriptEntry): boolean =>
  entry.kind === "card" && entry.state.status === "pending"

/** The entry's item, dismissed or not; none once it no longer waits on the owner. */
export const waitingItem = (entry: TranscriptEntry): Effect.Effect<Option.Option<InboxItem>, never, RequestRepo> =>
  Effect.gen(function* () {
    if (entry.kind !== "card" || entry.state.status !== "pending") return Option.none()
    const requestId = cardRequestId(entry.card)
    const request = requestId === undefined ? Option.none() : yield* orDie((yield* RequestRepo).get(requestId))
    if (Option.isSome(request) && request.value.status !== "pending") return Option.none()
    return Option.some<InboxItem>({
      source: "card",
      id: entry.id,
      entry,
      ...(Option.isSome(request) ? { request: request.value } : {}),
    })
  })

/** What waits on the owner in these chats, oldest first, without the dismissed items (the roster snapshot). */
export const inboxItems = (
  conversationIds: ReadonlySet<ConversationId>,
): Effect.Effect<ReadonlyArray<InboxItem>, never, EntryRepo | RequestRepo | InboxRepo> =>
  Effect.gen(function* () {
    const pending = (yield* orDie((yield* EntryRepo).listPendingCards())).filter((e) =>
      conversationIds.has(e.conversationId),
    )
    const dismissed = yield* orDie((yield* InboxRepo).dismissed(pending.map((e) => e.id)))
    const items = yield* Effect.forEach(
      pending.filter((e) => !dismissed.has(e.id)),
      waitingItem,
    )
    return items.flatMap((item) => (Option.isSome(item) ? [item.value] : []))
  })
