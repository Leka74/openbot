// The Inbox: what waits on the owner across every Bot and group chat, kept live in the roster.
// The brain derives the items from what it already has; it only stores what the owner marked done.
import { Schema } from "effect"
import { withUnknownFallback } from "./base.ts"
import { RuntimeRequest } from "./runtime-request.ts"
import { CardEntry } from "./transcript.ts"

/**
 * A pending card in a chat: a question, an approval, a form, a secret, a takeover, a `show_ui` card
 * with actions or a Slack draft. It leaves the list once it is answered, wherever that happens.
 */
export const InboxCardItem = Schema.Struct({
  source: Schema.Literal("card"),
  /** The card's entry id. */
  id: Schema.String,
  entry: CardEntry,
  /** The request behind a question, approval, form, secret or takeover card. */
  request: Schema.optionalKey(RuntimeRequest),
})

// Other sources (a Slack message to answer, an email) join as new members; older clients skip them.
export const InboxItemMembers = [InboxCardItem] as const
const inboxItemFallback = withUnknownFallback({
  members: InboxItemMembers,
  tag: "source",
  keep: { id: Schema.String },
})
export const InboxItem = inboxItemFallback.schema
export type InboxItem = typeof InboxItem.Type
export type KnownInboxItem = (typeof InboxItemMembers)[number]["Type"]
