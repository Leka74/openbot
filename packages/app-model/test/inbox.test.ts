import { describe, expect, test } from "bun:test"
import {
  type Bot,
  type BotActivity,
  type BotId,
  type Card,
  type ConversationId,
  type ConversationSummary,
  type EntryId,
  type InboxItem,
  type RequestId,
  type RuntimeRequest,
  type Task,
  type TaskId,
  defaultBotAvatar,
  emptyRosterState,
  type RosterState,
  type TranscriptEntry,
} from "@openbot/contracts"
import { formatAgo } from "../src/format.ts"
import { askContext, buildInbox, type ClosedInboxItem, inboxFilters, inboxTabs, needsYouRows } from "../src/inbox.ts"

const bot = (id: string, name: string): Bot =>
  ({ id: id as BotId, name, avatar: defaultBotAvatar(id), directConversationId: `cnv_${id}` }) as unknown as Bot

const group: ConversationSummary = {
  id: "cnv_launch" as ConversationId,
  kind: "group",
  title: "Launch crew",
  botIds: ["bot_rel" as BotId],
  lastActivityAt: 0,
  unreadCount: 0,
  pendingRequestCount: 0,
  hiddenFromSidebar: false,
}

const item = (
  id: string,
  at: number,
  card: Card,
  options: { readonly conversationId?: string; readonly blocking?: boolean } = {},
): InboxItem => {
  const conversationId = (options.conversationId ?? "cnv_bot_ada") as ConversationId
  const request =
    options.blocking === undefined
      ? undefined
      : ({ id: `req_${id}` as RequestId, botId: "bot_ada" as BotId, blocking: options.blocking } as RuntimeRequest)
  return {
    source: "card",
    id,
    entry: {
      id: id as EntryId,
      conversationId,
      revision: 0,
      createdAt: at,
      updatedAt: at,
      author: { kind: "bot", botId: (options.conversationId === undefined ? "bot_ada" : "bot_rel") as BotId },
      kind: "card",
      card,
      state: { status: "pending" },
    },
    ...(request ? { request } : {}),
  }
}

const question: Card = {
  type: "question",
  requestId: "req_q" as RequestId,
  questions: [{ id: "q", prompt: "Which venue should I hold?", options: [], multiSelect: false }] as never,
}
const decision: Card = {
  type: "ui",
  version: 1,
  title: "Roll 2.0.22 out to everyone?",
  subtitle: "No new crashes",
  blocks: [],
  actions: [{ id: "go", label: "Roll out" }],
  fallback: "Roll out?",
}
const draft: Card = {
  type: "slack-draft",
  team: "Acme",
  channelId: "D1",
  to: "Dana Whitfield",
  text: "Hi Dana, the 9th works.\nTalk soon",
}
const approval: Card = {
  type: "approval",
  requestId: "req_a" as RequestId,
  title: "Run a command?",
  command: "rm -rf build",
}

const state = (items: ReadonlyArray<InboxItem>, extra: Partial<RosterState> = {}): RosterState => ({
  ...emptyRosterState,
  bots: new Map([
    ["bot_ada" as BotId, bot("bot_ada", "Ada")],
    ["bot_rel" as BotId, bot("bot_rel", "Release Engineer")],
  ]),
  conversations: new Map([[group.id, group]]),
  inbox: new Map(items.map((i) => [i.id, i])),
  ...extra,
})

describe("needsYouRows", () => {
  test("what holds up a turn first, then the oldest first", () => {
    const rows = needsYouRows(
      state([
        item("ent_draft", 3, draft),
        item("ent_q", 1, question, { blocking: false }),
        item("ent_ui", 2, decision, { conversationId: "cnv_launch" }),
        item("ent_approval", 4, approval, { blocking: true }),
      ]),
    )
    expect(rows.map((r) => r.id)).toEqual(["ent_approval", "ent_q", "ent_ui", "ent_draft"])
  })

  test("each kind reads as what is asked, with where it was asked", () => {
    const rows = needsYouRows(
      state([
        item("ent_q", 1, question),
        item("ent_ui", 2, decision, { conversationId: "cnv_launch" }),
        item("ent_draft", 3, draft),
        item("ent_approval", 4, approval),
      ]),
    )
    expect(rows.map((r) => [r.label, r.title, r.preview, r.bot?.name, r.where])).toEqual([
      ["Question", "Which venue should I hold?", undefined, "Ada", undefined],
      ["Decision", "Roll 2.0.22 out to everyone?", "No new crashes", "Release Engineer", "Launch crew"],
      ["Slack draft", "Reply to Dana Whitfield", "Hi Dana, the 9th works.", "Ada", undefined],
      ["Approval", "Run a command?", "rm -rf build", "Ada", undefined],
    ])
  })

  test("a stopped turn is high priority, any other ask medium, a card waiting on its own low", () => {
    const rows = needsYouRows(
      state([
        item("ent_approval", 1, approval, { blocking: true }),
        item("ent_q", 2, question, { blocking: false }),
        item("ent_ui", 3, decision, { conversationId: "cnv_launch" }),
      ]),
    )
    expect(rows.map((r) => r.priority)).toEqual(["high", "medium", "low"])
  })

  test("put off for later goes last, in the order put off; unknown sources are skipped", () => {
    const unknown = { source: "unknown", originalTag: "gmail", id: "mail_1" } as InboxItem
    const rows = needsYouRows(
      state([item("ent_1", 1, question), item("ent_2", 2, draft), item("ent_3", 3, approval), unknown]),
      ["ent_2", "ent_1"],
    )
    expect(rows.map((r) => r.id)).toEqual(["ent_3", "ent_2", "ent_1"])
  })
})

describe("buildInbox happening", () => {
  test("Bots mid-turn, then their running and queued work, the longest running first", () => {
    const activity = (botId: string, state: BotActivity["state"], since: number): BotActivity => ({
      botId: botId as BotId,
      state,
      since,
      conversationId: "cnv_launch" as ConversationId,
      label: "Running a command",
    })
    const task = (id: string, status: Task["status"], createdAt: number, extra: Partial<Task> = {}): Task =>
      ({
        id: id as TaskId,
        botId: "bot_ada" as BotId,
        conversationId: "cnv_bot_ada" as ConversationId,
        title: id,
        brief: id,
        status,
        createdAt,
        updatedAt: createdAt,
        ...extra,
      }) as Task
    const model = buildInbox(
      state([], {
        activities: new Map([
          ["bot_rel" as BotId, activity("bot_rel", "working", 5)],
          ["bot_ada" as BotId, activity("bot_ada", "waiting", 1)],
        ]),
        tasks: new Map([
          ["tsk_b" as TaskId, task("tsk_b", "queued", 3)],
          ["tsk_a" as TaskId, task("tsk_a", "running", 2, { startedAt: 2, progress: "Reading web pages" })],
          ["tsk_done" as TaskId, task("tsk_done", "succeeded", 1)],
        ]),
      }),
    )
    expect(model.happening.map((r) => [r.key, r.title, r.detail])).toEqual([
      ["turn:bot_rel", "Replying in Launch crew", "Running a command"],
      ["task:tsk_a", "tsk_a", "Reading web pages"],
      ["task:tsk_b", "tsk_b", "Queued"],
    ])
  })
})

describe("inboxFilters", () => {
  test("one chip per Bot with its count, the most first", () => {
    const rows = needsYouRows(
      state([
        item("ent_1", 1, question),
        item("ent_2", 2, decision, { conversationId: "cnv_launch" }),
        item("ent_3", 3, draft),
      ]),
    )
    expect(inboxFilters(rows).map((f) => [f.key, f.count])).toEqual([
      ["bot_ada", 2],
      ["bot_rel", 1],
    ])
  })
})

describe("inboxTabs", () => {
  const model = () =>
    buildInbox(
      state(
        [
          item("ent_1", 1, question),
          item("ent_2", 2, decision, { conversationId: "cnv_launch" }),
          item("ent_3", 3, draft),
          item("ent_4", 4, approval),
        ],
        {
          activities: new Map([
            [
              "bot_rel" as BotId,
              { botId: "bot_rel" as BotId, state: "working", since: 1, conversationId: "cnv_launch" as ConversationId },
            ],
          ]),
        },
      ),
    )
  const closedAs = (rows: ReturnType<typeof model>["needsYou"], id: string, at: number): [string, ClosedInboxItem] => [
    id,
    { row: rows.find((r) => r.id === id)!, outcome: "Marked done", at },
  ]

  test("what was closed here leaves Needs you for Closed, newest first; the counts follow", () => {
    const inbox = model()
    const closed = new Map([closedAs(inbox.needsYou, "ent_1", 10), closedAs(inbox.needsYou, "ent_3", 20)])
    const tabs = inboxTabs(inbox, closed, "needs", undefined)
    expect(tabs.needsYou.map((r) => r.id)).toEqual(["ent_2", "ent_4"])
    expect(tabs.closed.map((c) => c.row.id)).toEqual(["ent_3", "ent_1"])
    expect(tabs.counts).toEqual({ needs: 2, progress: 1, closed: 2 })
  })

  test("the chips count the open tab; a chip narrows every tab but not the counts", () => {
    const inbox = model()
    const closed = new Map([closedAs(inbox.needsYou, "ent_2", 10)])
    expect(inboxTabs(inbox, closed, "needs", undefined).filters.map((f) => [f.key, f.count])).toEqual([["bot_ada", 3]])
    expect(inboxTabs(inbox, closed, "closed", undefined).filters.map((f) => [f.key, f.count])).toEqual([["bot_rel", 1]])
    const ada = inboxTabs(inbox, closed, "needs", "bot_ada")
    expect(ada.filter).toBe("bot_ada")
    expect(ada.needsYou.map((r) => r.id)).toEqual(["ent_1", "ent_3", "ent_4"])
    expect(ada.happening).toEqual([])
    expect(ada.closed).toEqual([])
    expect(ada.counts).toEqual({ needs: 3, progress: 1, closed: 1 })
  })

  test("a chip whose Bot has nothing left in the open tab falls back to All", () => {
    const inbox = model()
    const tabs = inboxTabs(inbox, new Map(), "progress", "bot_ada")
    expect(tabs.filter).toBeUndefined()
    expect(tabs.happening.map((r) => r.key)).toEqual(["turn:bot_rel"])
    expect(tabs.needsYou).toHaveLength(4)
  })
})

describe("askContext", () => {
  const message = (id: string, role: "user" | "bot", text: string, botId = "bot_rel"): TranscriptEntry =>
    ({
      id: id as EntryId,
      kind: "message",
      role,
      text,
      author: role === "user" ? { kind: "user" } : { kind: "bot", botId: botId as BotId },
    }) as TranscriptEntry
  const card = { id: "ent_card", kind: "card", author: { kind: "bot", botId: "bot_rel" } } as TranscriptEntry

  test("the Bot's words right before its card are the ask; the owner's last message is what it answers", () => {
    const context = askContext(
      [
        message("m1", "user", "Cut the release"),
        message("m2", "bot", "On it."),
        message("m3", "user", "How is 2.0.22 doing at 10%?"),
        message("m4", "bot", "Crash-free sessions are at 99.3%.", "bot_data"),
        message("m5", "bot", "26 hours at 10%, no new crashes."),
        message("m6", "bot", "Ready to roll it out to everyone?"),
        card,
        message("m7", "user", "Later message"),
      ],
      "ent_card" as EntryId,
    )
    expect(context.lead.map((m) => m.id)).toEqual(["m5", "m6"] as EntryId[])
    expect(context.trigger?.id).toBe("m3" as EntryId)
    expect(context.earlier.map((m) => m.id)).toEqual(["m1", "m2", "m3", "m4"] as EntryId[])
  })

  test("only the card's own turn is its lead-in", () => {
    const inTurn = (entry: TranscriptEntry, turnId: string) => ({ ...entry, turnId }) as TranscriptEntry
    const context = askContext(
      [
        message("m1", "user", "Book it"),
        inTurn(message("m2", "bot", "Booked."), "trn_1"),
        inTurn(message("m3", "bot", "Archiving old builds next."), "trn_2"),
        inTurn(card, "trn_2"),
      ],
      "ent_card" as EntryId,
    )
    expect(context.lead.map((m) => m.id)).toEqual(["m3"] as EntryId[])
    expect(context.earlier.map((m) => m.id)).toEqual(["m1", "m2"] as EntryId[])
  })

  test("a card with nothing before it has no context", () => {
    expect(askContext([card], "ent_card" as EntryId)).toEqual({ trigger: undefined, lead: [], earlier: [] })
  })
})

describe("formatAgo", () => {
  const now = new Date(2026, 11, 15, 15, 20).getTime()
  test("minutes and hours ago, then the list time", () => {
    expect(formatAgo(now - 20_000, now)).toBe("Just now")
    expect(formatAgo(now - 6 * 60_000, now)).toBe("6 min ago")
    expect(formatAgo(now - 3 * 60 * 60_000, now)).toBe("3 h ago")
    expect(formatAgo(new Date(2026, 11, 14, 9, 0).getTime(), now)).toBe("Yesterday")
  })
})
