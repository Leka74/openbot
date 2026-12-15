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
} from "@openbot/contracts"
import { buildInbox, needsYouRows } from "../src/inbox.ts"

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
