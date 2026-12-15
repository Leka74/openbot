// The Inbox (pure, unit-tested): what waits on the owner across every Bot and group chat, in the
// order to answer it, "In progress": the work running right now, and what led up to an ask.
import type {
  Bot,
  BotId,
  ConversationId,
  ConversationSummary,
  EntryId,
  KnownCard,
  KnownInboxItem,
  RosterState,
  TranscriptEntry,
  TranscriptEntryOf,
} from "@openbot/contracts"

export type NeedsYouKind = "approval" | "question" | "form" | "secret" | "takeover" | "decision" | "slack-draft"

/** high: a Bot's turn is stopped until the owner answers; medium: a Bot asked; low: a card waits (a decision, a draft). */
export type NeedsYouPriority = "high" | "medium" | "low"

export interface NeedsYouRow {
  readonly id: string
  readonly item: KnownInboxItem
  readonly kind: NeedsYouKind
  /** "Approval", "Question", "Slack draft"… */
  readonly label: string
  readonly title: string
  readonly preview: string | undefined
  readonly bot: Bot | undefined
  readonly conversationId: ConversationId
  readonly entryId: EntryId
  /** The group chat or routine it was asked in; undefined in the Bot's own chat. */
  readonly where: string | undefined
  readonly at: number
  /** A turn is stopped until the owner answers. */
  readonly blocking: boolean
  readonly priority: NeedsYouPriority
}

export interface HappeningRow {
  readonly key: string
  readonly kind: "task" | "turn"
  readonly bot: Bot | undefined
  readonly title: string
  /** "Queued", "Running a command", "Waiting for you"… */
  readonly detail: string
  readonly conversationId: ConversationId | undefined
  readonly since: number
}

export interface InboxModel {
  readonly needsYou: ReadonlyArray<NeedsYouRow>
  readonly happening: ReadonlyArray<HappeningRow>
}

const KINDS: Record<string, { readonly kind: NeedsYouKind; readonly label: string }> = {
  approval: { kind: "approval", label: "Approval" },
  question: { kind: "question", label: "Question" },
  form: { kind: "form", label: "Form" },
  "secret-request": { kind: "secret", label: "Secret" },
  handoff: { kind: "takeover", label: "Takeover" },
  ui: { kind: "decision", label: "Decision" },
  "slack-draft": { kind: "slack-draft", label: "Slack draft" },
}

const firstLine = (text: string): string => text.trim().split("\n")[0]!.trim()

const describe = (card: KnownCard): { readonly title: string; readonly preview: string | undefined } => {
  switch (card.type) {
    case "approval":
      return { title: card.title, preview: card.summary ?? card.command ?? card.reason }
    case "question": {
      const first = card.questions[0]
      const title = card.title ?? first?.header ?? first?.prompt ?? "Question"
      return { title, preview: first !== undefined && first.prompt !== title ? first.prompt : undefined }
    }
    case "form":
      return { title: card.title, preview: card.description }
    case "secret-request":
      return { title: card.label, preview: card.description }
    case "handoff":
      return { title: card.instruction, preview: undefined }
    case "ui":
      return { title: card.title ?? card.fallback, preview: card.subtitle ?? (card.title ? card.fallback : undefined) }
    case "slack-draft":
      return { title: `Reply to ${card.to}`, preview: firstLine(card.text) }
    case "routine":
      return { title: card.name, preview: undefined }
  }
}

const priorityOf = (request: KnownInboxItem["request"]): NeedsYouPriority => {
  if (request === undefined) return "low"
  return request.blocking ? "high" : "medium"
}

const whereIn = (summary: ConversationSummary | undefined): string | undefined =>
  summary === undefined || summary.kind === "direct" ? undefined : summary.title

const needsYouRow = (
  item: KnownInboxItem,
  state: Pick<RosterState, "bots" | "conversations">,
): NeedsYouRow | undefined => {
  const { entry, request } = item
  const card = entry.card
  if (card.type === "unknown") return undefined
  const kind = KINDS[card.type]
  if (kind === undefined) return undefined
  const botId = entry.author.kind === "bot" ? entry.author.botId : request?.botId
  return {
    id: item.id,
    item,
    ...kind,
    ...describe(card),
    bot: botId === undefined ? undefined : state.bots.get(botId as BotId),
    conversationId: entry.conversationId,
    entryId: entry.id,
    where: whereIn(state.conversations.get(entry.conversationId)),
    at: entry.createdAt,
    blocking: request?.blocking === true,
    priority: priorityOf(request),
  }
}

/**
 * What waits on the owner: whatever holds up a Bot's turn first, then the oldest first, so nothing
 * waits forever behind newer asks. `later` (skipped for now, in the order skipped) goes last.
 */
export const needsYouRows = (
  state: Pick<RosterState, "bots" | "conversations" | "inbox">,
  later: ReadonlyArray<string> = [],
): ReadonlyArray<NeedsYouRow> => {
  const rows: NeedsYouRow[] = []
  for (const item of state.inbox.values()) {
    if (item.source === "unknown") continue
    const row = needsYouRow(item, state)
    if (row !== undefined) rows.push(row)
  }
  const skipped = (row: NeedsYouRow) => later.indexOf(row.id)
  return rows.sort(
    (a, b) =>
      skipped(a) - skipped(b) || Number(b.blocking) - Number(a.blocking) || a.at - b.at || (a.id < b.id ? -1 : 1),
  )
}

const taskDetail = (task: { readonly status: string; readonly waiting?: boolean; readonly progress?: string }) => {
  if (task.waiting) return "Waiting for you"
  if (task.status === "queued") return "Queued"
  return task.progress ?? "Working"
}

/** Running work: Bots mid-turn, then their background tasks, the longest running first. */
export const happeningRows = (
  state: Pick<RosterState, "bots" | "conversations" | "activities" | "tasks">,
): ReadonlyArray<HappeningRow> => {
  const turns: HappeningRow[] = []
  for (const activity of state.activities.values()) {
    if (activity.state !== "thinking" && activity.state !== "working") continue
    const bot = state.bots.get(activity.botId)
    if (bot === undefined) continue
    const summary = activity.conversationId === undefined ? undefined : state.conversations.get(activity.conversationId)
    turns.push({
      key: `turn:${activity.botId}`,
      kind: "turn",
      bot,
      title: summary?.kind === "group" ? `Replying in ${summary.title}` : "Replying to you",
      detail: activity.label ?? "Thinking…",
      conversationId: activity.conversationId,
      since: activity.since,
    })
  }
  const tasks: HappeningRow[] = []
  for (const task of state.tasks.values()) {
    if (task.status !== "queued" && task.status !== "running") continue
    tasks.push({
      key: `task:${task.id}`,
      kind: "task",
      bot: state.bots.get(task.botId),
      title: task.title,
      detail: taskDetail(task),
      conversationId: task.conversationId,
      since: task.startedAt ?? task.createdAt,
    })
  }
  const bySince = (a: HappeningRow, b: HappeningRow) => a.since - b.since
  return [...turns.sort(bySince), ...tasks.sort(bySince)]
}

export const buildInbox = (
  state: Pick<RosterState, "bots" | "conversations" | "activities" | "tasks" | "inbox">,
  later: ReadonlyArray<string> = [],
): InboxModel => ({ needsYou: needsYouRows(state, later), happening: happeningRows(state) })

export interface InboxFilter {
  /** A Bot's id; later a source such as Slack or Gmail. */
  readonly key: string
  readonly bot: Bot | undefined
  readonly count: number
}

/** The filter chips over a list: one per Bot with something in it, the most first. */
export const inboxFilters = (rows: ReadonlyArray<{ readonly bot: Bot | undefined }>): ReadonlyArray<InboxFilter> => {
  const byKey = new Map<string, InboxFilter>()
  for (const row of rows) {
    if (row.bot === undefined) continue
    const known = byKey.get(row.bot.id)
    byKey.set(row.bot.id, { key: row.bot.id, bot: row.bot, count: (known?.count ?? 0) + 1 })
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.bot!.name.localeCompare(b.bot!.name))
}

type MessageEntry = TranscriptEntryOf<"message">

export interface AskContext {
  /** The owner's message the ask answers: the last one before it. */
  readonly trigger: MessageEntry | undefined
  /** What the Bot wrote right before its card (in that turn): the ask in its own words. */
  readonly lead: ReadonlyArray<MessageEntry>
  /** The messages before the lead, oldest first (the trigger among them), shown on request. */
  readonly earlier: ReadonlyArray<MessageEntry>
}

const EARLIER = 20

/** What led up to the card `entryId` in its chat's transcript (oldest first). */
export const askContext = (transcript: ReadonlyArray<TranscriptEntry>, entryId: EntryId): AskContext => {
  const at = transcript.findIndex((e) => e.id === entryId)
  const card = transcript[at]
  const messages = transcript
    .slice(0, Math.max(at, 0))
    .filter((e): e is MessageEntry => e.kind === "message" && e.text.trim() !== "")
  let start = messages.length
  while (start > 0 && sameAuthor(messages[start - 1]!, card)) start--
  const earlier = messages.slice(Math.max(0, start - EARLIER), start)
  return {
    trigger: earlier.findLast((m) => m.role === "user"),
    lead: messages.slice(start),
    earlier,
  }
}

/** Written by the card's Bot, in the same turn when the card belongs to one. */
const sameAuthor = (message: MessageEntry, card: TranscriptEntry | undefined): boolean =>
  card?.author.kind === "bot" &&
  message.author.kind === "bot" &&
  message.author.botId === card.author.botId &&
  (card.turnId === undefined || message.turnId === card.turnId)

export type InboxTab = "needs" | "progress" | "closed"

/** An item that left Needs you this session: answered (held for Undo, or sent), marked done, or closed elsewhere. */
export interface ClosedInboxItem {
  readonly row: NeedsYouRow
  /** "Roll out to 100%", "Marked done", "Closed in its chat"… */
  readonly outcome: string
  readonly at: number
}

export interface InboxTabs {
  readonly counts: Readonly<Record<InboxTab, number>>
  /** The chips over the open tab. */
  readonly filters: ReadonlyArray<InboxFilter>
  /** The chip in effect: none once its Bot has nothing left in the open tab. */
  readonly filter: string | undefined
  /** Needs you without what was closed here, through the chip. */
  readonly needsYou: ReadonlyArray<NeedsYouRow>
  readonly happening: ReadonlyArray<HappeningRow>
  /** Newest first. */
  readonly closed: ReadonlyArray<ClosedInboxItem>
}

/** The three tabs' rows and counts, the open tab's filter chips, and the chip applied to every tab. */
export const inboxTabs = (
  inbox: InboxModel,
  closed: ReadonlyMap<string, ClosedInboxItem>,
  tab: InboxTab,
  chip: string | undefined,
): InboxTabs => {
  const waiting = inbox.needsYou.filter((r) => !closed.has(r.id))
  const closedItems = [...closed.values()].sort((a, b) => b.at - a.at)
  const open: Record<InboxTab, ReadonlyArray<{ readonly bot: Bot | undefined }>> = {
    needs: waiting,
    progress: inbox.happening,
    closed: closedItems.map((c) => c.row),
  }
  const filters = inboxFilters(open[tab])
  const filter = filters.some((f) => f.key === chip) ? chip : undefined
  const shown = (bot: Bot | undefined) => filter === undefined || bot?.id === filter
  return {
    counts: { needs: waiting.length, progress: inbox.happening.length, closed: closed.size },
    filters,
    filter,
    needsYou: waiting.filter((r) => shown(r.bot)),
    happening: inbox.happening.filter((r) => shown(r.bot)),
    closed: closedItems.filter((c) => shown(c.row.bot)),
  }
}
