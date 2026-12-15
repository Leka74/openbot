// "Needs you" (pure, unit-tested): what waits on the owner across every Bot and group chat, in the
// order to answer it, and "What's happening": the work running right now.
import type {
  Bot,
  BotId,
  ConversationId,
  ConversationSummary,
  EntryId,
  KnownCard,
  KnownInboxItem,
  RosterState,
} from "@openbot/contracts"

export type NeedsYouKind = "approval" | "question" | "form" | "secret" | "takeover" | "decision" | "slack-draft"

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
