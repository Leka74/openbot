import { describe, expect, test } from "bun:test"
import type {
  ConversationId,
  EntryId,
  KnownRosterChange,
  KnownRosterStreamItem,
  RequestId,
  RuntimeRequest,
} from "@openbot/contracts"
import { Effect, Stream } from "effect"
import { BootRecovery, ConversationService, InboxRepo, LiveHub, Orchestrator } from "../../src/ports/index.ts"
import { makeRequest, runTest } from "../../src/testing/index.ts"
import { appLayer, collect, createBot, eventually } from "./helpers.ts"

type Change<T extends KnownRosterChange["type"]> = Extract<KnownRosterChange, { type: T }>

const inboxChanges = (items: ReadonlyArray<KnownRosterStreamItem>) =>
  items.flatMap((i): ReadonlyArray<Change<"inbox.upserted"> | Change<"inbox.removed">> =>
    i.kind === "change" && (i.change.type === "inbox.upserted" || i.change.type === "inbox.removed") ? [i.change] : [],
  )

/** "+id" for an upsert, "-id" for a removal, in order. */
const marks = (items: ReadonlyArray<KnownRosterStreamItem>) =>
  inboxChanges(items).map((c) => (c.type === "inbox.upserted" ? `+${c.item.id}` : `-${c.itemId}`))

const snapshotInbox = Effect.gen(function* () {
  const hub = yield* LiveHub
  const [first] = yield* Stream.runCollect(hub.subscribeRoster({}).pipe(Stream.take(1)))
  if (first?.kind !== "snapshot") throw new Error("expected a snapshot")
  return first.inbox ?? []
})

/** A Bot's chat with: a pending approval (and its request), a pending `show_ui` decision, an info card. */
const seed = Effect.gen(function* () {
  const conversations = yield* ConversationService
  const ada = yield* createBot("Ada")
  const dm = ada.directConversationId
  const author = { kind: "bot" as const, botId: ada.id }
  const requestId = "req_deploy" as RequestId
  const approvalId = "ent_approval" as EntryId
  const request = makeRequest({ id: requestId, conversationId: dm, botId: ada.id, cardEntryId: approvalId })
  yield* conversations.upsertRequest(request)
  yield* conversations.appendEntry({
    id: approvalId,
    kind: "card",
    conversationId: dm,
    author,
    card: { type: "approval", requestId, title: "Run deploy.sh", command: "./deploy.sh" },
    state: { status: "pending" },
  })
  const ui = { type: "ui" as const, version: 1, blocks: [], fallback: "Roll 2.0.22 out to everyone?" }
  const decision = yield* conversations.appendEntry({
    kind: "card",
    conversationId: dm,
    author,
    card: { ...ui, actions: [{ id: "roll", label: "Roll out" }] },
    state: { status: "pending" },
  })
  yield* conversations.appendEntry({
    kind: "card",
    conversationId: dm,
    author,
    card: { ...ui, fallback: "Rolling out" },
    state: { status: "info" },
  })
  return { ada, dm, request, approvalId, decisionId: decision.id }
})

describe("the inbox", () => {
  test("the roster snapshot carries what waits on the owner, with each card's request", async () => {
    const out = await runTest(
      Effect.gen(function* () {
        const seeded = yield* seed
        return { seeded, inbox: yield* snapshotInbox }
      }),
      appLayer(),
    )
    const { approvalId, decisionId, request } = out.seeded
    // same clock: the repository's id order
    expect(out.inbox.map((i) => i.id).sort()).toEqual([approvalId, decisionId].sort())
    const approval = out.inbox.find((i) => i.id === approvalId)
    const decision = out.inbox.find((i) => i.id === decisionId)
    expect(approval?.source === "card" && approval.request).toEqual(request)
    expect(decision?.source === "card" && decision.request).toBeUndefined()
  })

  test("new, answered, resolved and deleted cards reach every connected client live", async () => {
    const out = await runTest(
      Effect.gen(function* () {
        const conversations = yield* ConversationService
        const hub = yield* LiveHub
        const phone = yield* collect(hub.subscribeRoster({}))
        const desktop = yield* collect(hub.subscribeRoster({}))
        const { dm, ada, request, approvalId, decisionId } = yield* seed
        // a handoff's expiry is pushed back: the item changes, it doesn't leave
        yield* conversations.upsertRequest({ ...request, expiresAt: 99 })
        // the owner answers the decision in the chat
        yield* conversations.updateEntry(decisionId, (e) =>
          e.kind === "card" ? { ...e, state: { status: "resolved", detail: "Roll out" } } : e,
        )
        // the approval expires: its request first, then its card (as ApprovalService.finish does)
        const expired: RuntimeRequest = { ...request, status: "expired", resolvedAt: 100 }
        yield* conversations.upsertRequest(expired)
        yield* conversations.updateEntry(approvalId, (e) =>
          e.kind === "card" ? { ...e, state: { status: "expired" } } : e,
        )
        // a card retracted while pending, and a group deleted with its pending card
        const retracted = yield* conversations.appendEntry({
          kind: "card",
          conversationId: dm,
          author: { kind: "bot", botId: ada.id },
          card: { type: "slack-draft", team: "Acme", channelId: "D1", to: "Dana", text: "Yes, the 9th works." },
          state: { status: "pending" },
        })
        yield* conversations.removeEntry(retracted.id)
        const bo = yield* createBot("Bo")
        const group = yield* conversations.createGroup({ title: "Launch crew", memberBotIds: [ada.id, bo.id] })
        const inGroup = yield* conversations.appendEntry({
          kind: "card",
          conversationId: group.id,
          author: { kind: "bot", botId: bo.id },
          card: { type: "ui", version: 1, blocks: [], fallback: "Ship it?", actions: [{ id: "ship", label: "Ship" }] },
          state: { status: "pending" },
        })
        yield* conversations.removeGroup(group.id)
        const expected = [
          `+${approvalId}`,
          `+${decisionId}`,
          `+${approvalId}`,
          `-${decisionId}`,
          `-${approvalId}`,
          `-${approvalId}`,
          `+${retracted.id}`,
          `-${retracted.id}`,
          `+${inGroup.id}`,
          `-${inGroup.id}`,
        ]
        yield* eventually(
          Effect.map(desktop.items, (items) => marks(items).length >= expected.length),
          "every inbox change",
        )
        const extended = inboxChanges(yield* desktop.items)[2]
        return {
          expected,
          phone: marks(yield* phone.items),
          desktop: marks(yield* desktop.items),
          extended: extended?.type === "inbox.upserted" && extended.item.source === "card" && extended.item.request,
          after: yield* snapshotInbox,
        }
      }),
      appLayer(),
    )
    expect(out.desktop).toEqual(out.expected)
    expect(out.phone).toEqual(out.expected)
    expect(out.extended).toMatchObject({ expiresAt: 99 })
    expect(out.after).toEqual([])
  })

  test("a dismissed item leaves every client and later snapshots, until its card no longer waits", async () => {
    const out = await runTest(
      Effect.gen(function* () {
        const conversations = yield* ConversationService
        const hub = yield* LiveHub
        const inbox = yield* InboxRepo
        const { dm, decisionId, approvalId } = yield* seed
        const live = yield* collect(hub.subscribeRoster({}))
        yield* conversations.dismissInboxItem(decisionId)
        yield* conversations.dismissInboxItem(decisionId)
        // the Bot updates the dismissed card (update_ui): it stays off the list
        yield* conversations.updateEntry(decisionId, (e) =>
          e.kind === "card" && e.card.type === "ui" ? { ...e, card: { ...e.card, subtitle: "26 hours at 10%" } } : e,
        )
        const afterDismiss = yield* snapshotInbox
        const summary = yield* conversations.summary(dm)
        const kept = yield* inbox.dismissed([decisionId])
        // answered in its chat later: the dismissal is no longer needed
        yield* conversations.updateEntry(decisionId, (e) =>
          e.kind === "card" ? { ...e, state: { status: "resolved", detail: "Roll out" } } : e,
        )
        yield* eventually(
          Effect.map(live.items, (items) => marks(items).length >= 3),
          "the removals",
        )
        return {
          live: marks(yield* live.items),
          afterDismiss: afterDismiss.map((i) => i.id),
          kept: [...kept],
          forgotten: [...(yield* inbox.dismissed([decisionId]))],
          missing: yield* Effect.flip(conversations.dismissInboxItem("ent_nope")),
          answered: yield* conversations.dismissInboxItem(decisionId),
          stillPending: summary.pendingRequestCount,
          approvalId,
          decisionId,
        }
      }),
      appLayer(),
    )
    expect(out.live).toEqual([`-${out.decisionId}`, `-${out.decisionId}`, `-${out.decisionId}`])
    expect(out.afterDismiss).toEqual([out.approvalId])
    expect(out.kept).toEqual([out.decisionId])
    expect(out.forgotten).toEqual([])
    expect(out.missing).toMatchObject({ _tag: "NotFound", entity: "inbox item" })
    expect(out.answered).toBeUndefined()
    // the card still waits in its chat, but only the approval still needs the owner there
    expect(out.stillPending).toBe(1)
  })

  test("Done takes an item off its chat's needs-you count, on every client live; an answer leaves it off", async () => {
    const out = await runTest(
      Effect.gen(function* () {
        const conversations = yield* ConversationService
        const hub = yield* LiveHub
        const { ada, dm, approvalId, decisionId } = yield* seed
        const bo = yield* createBot("Bo")
        const group = yield* conversations.createGroup({ title: "Launch crew", memberBotIds: [ada.id, bo.id] })
        const draft = yield* conversations.appendEntry({
          kind: "card",
          conversationId: group.id,
          author: { kind: "bot", botId: bo.id },
          card: { type: "slack-draft", team: "Acme", channelId: "D1", to: "Dana", text: "Yes, the 9th works." },
          state: { status: "pending" },
        })
        const phone = yield* collect(hub.subscribeRoster({}))
        const desktop = yield* collect(hub.subscribeRoster({}))
        const before = { dm: (yield* conversations.summary(dm)).pendingRequestCount }
        yield* conversations.dismissInboxItem(approvalId)
        yield* conversations.dismissInboxItem(draft.id)
        yield* conversations.dismissInboxItem(decisionId)
        // answered in its chat after Done: still off
        yield* conversations.updateEntry(decisionId, (e) =>
          e.kind === "card" ? { ...e, state: { status: "resolved", detail: "Roll out" } } : e,
        )
        // a new ask in the chat counts again
        yield* conversations.appendEntry({
          kind: "card",
          conversationId: dm,
          author: { kind: "bot", botId: ada.id },
          card: { type: "ui", version: 1, blocks: [], fallback: "Ship it?", actions: [{ id: "ship", label: "Ship" }] },
          state: { status: "pending" },
        })
        const chat = (id: ConversationId) => (id === dm ? "dm" : "group")
        const counts = (items: ReadonlyArray<KnownRosterStreamItem>) =>
          items.flatMap((i) =>
            i.kind === "change" && i.change.type === "conversation.upserted"
              ? [`${chat(i.change.conversation.id)}:${i.change.conversation.pendingRequestCount}`]
              : [],
          )
        yield* eventually(
          Effect.map(desktop.items, (items) => counts(items).includes("dm:1")),
          "the new ask",
        )
        const [first] = yield* Stream.runCollect(hub.subscribeRoster({}).pipe(Stream.take(1)))
        const reloaded = first?.kind === "snapshot" ? first.conversations : []
        return {
          before,
          phone: counts(yield* phone.items),
          desktop: counts(yield* desktop.items),
          reloaded: reloaded.map((c) => c.pendingRequestCount),
          group: (yield* conversations.summary(group.id)).pendingRequestCount,
        }
      }),
      appLayer(),
    )
    expect(out.before.dm).toBe(2)
    // the answer after Done changes nothing; the new ask counts
    const expected = ["dm:1", "group:0", "dm:0", "dm:1"]
    expect(out.desktop).toEqual(expected)
    expect(out.phone).toEqual(expected)
    expect(out.reloaded.sort()).toEqual([0, 0, 1])
    expect(out.group).toBe(0)
  })

  test("a client resuming after a restart sees the expired approvals leave, and their dismissals go", async () => {
    const out = await runTest(
      Effect.gen(function* () {
        const conversations = yield* ConversationService
        const hub = yield* LiveHub
        const inbox = yield* InboxRepo
        const { ada, dm, approvalId, decisionId } = yield* seed
        const requestId = "req_migrate" as RequestId
        const migrateId = "ent_migrate" as EntryId
        yield* conversations.upsertRequest(
          makeRequest({ id: requestId, conversationId: dm, botId: ada.id, cardEntryId: migrateId }),
        )
        yield* conversations.appendEntry({
          id: migrateId,
          kind: "card",
          conversationId: dm,
          author: { kind: "bot", botId: ada.id },
          card: { type: "approval", requestId, title: "Run migrate.sh", command: "./migrate.sh" },
          state: { status: "pending" },
        })
        yield* conversations.dismissInboxItem(approvalId)
        const [first] = yield* Stream.runCollect(hub.subscribeRoster({}).pipe(Stream.take(1)))
        if (first?.kind !== "snapshot") throw new Error("expected a snapshot")
        // the brain restarts: its pending requests expire, with their cards
        yield* (yield* Orchestrator).recover(yield* (yield* BootRecovery).run)
        const resumed = yield* Stream.runCollect(
          hub.subscribeRoster({ after: first.cursor }).pipe(Stream.takeUntil((i) => i.kind === "synchronized")),
        )
        return {
          resumed: marks(resumed).sort(),
          expected: [`-${approvalId}`, `-${migrateId}`].sort(),
          dismissed: [...(yield* inbox.dismissed([approvalId]))],
          after: (yield* snapshotInbox).map((i) => i.id),
          decisionId,
        }
      }),
      appLayer(),
    )
    expect(out.resumed).toEqual(out.expected)
    expect(out.dismissed).toEqual([])
    expect(out.after).toEqual([out.decisionId])
  })
})
