// E2E: the Inbox against the real brain. A Bot's card shows up live while the Inbox is open and leaves
// live when it is answered on another device; an answer given here is held for 5 seconds (Undo sends
// nothing), then reaches the Bot; Done is stored, so the item stays off after a reload and on another
// device while its card still waits in the chat, and it no longer flags the chat as needing the owner.
// Screenshots: e2e-inbox-*.png.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import type { Bot, EntryId } from "@openbot/contracts"
import type { Browser } from "playwright-core"
import {
  type AppPage,
  type Brain,
  connectRpc,
  eventually,
  hasChromium,
  launchBrowser,
  openApp,
  type Rpc,
  startBrain,
} from "./brain.ts"

/** Longer than the Inbox's 5 s hold. */
const PAST_HOLD = 6_500

describe.skipIf(!hasChromium)("e2e: the Inbox", () => {
  let brain: Brain
  let browser: Browser
  let rpc: Rpc
  let app: AppPage
  let iris: Bot
  let nonce = 0

  const row = (id: EntryId) => app.page.locator(`[data-inbox-item="${id}"]`)

  /** Iris posts a `show_ui` decision (through the Demo harness and the real MCP gateway); its entry id. */
  const decision = async (title: string): Promise<EntryId> => {
    const card = {
      title,
      subtitle: "26 hours at 10%, crash-free sessions at 99.3%",
      blocks: [
        {
          stats: [
            { label: "Crash-free", value: "99.3%" },
            { label: "New crash clusters", value: "0" },
          ],
        },
      ],
      actions: [
        { id: "roll", label: "Roll out to 100%", style: "primary" },
        { id: "hold", label: "Hold at 10%" },
      ],
      fallback: `${title} Roll out to 100% or hold at 10%.`,
    }
    await rpc.call((c) =>
      c["messages.send"]({
        conversationId: iris.directConversationId,
        text: `tool: show_ui ${JSON.stringify(card)}`,
        clientNonce: `e2e-inbox-${++nonce}`,
      }),
    )
    const state = await eventually(
      () => rpc.conversation(iris.directConversationId),
      (s) => [...s.entries.values()].some((e) => e.kind === "card" && e.card.type === "ui" && e.card.title === title),
      { label: `the card "${title}"` },
    )
    return [...state.entries.values()].find((e) => e.kind === "card" && e.card.type === "ui" && e.card.title === title)!
      .id
  }

  const cardStatus = async (id: EntryId) => {
    const entry = (await rpc.conversation(iris.directConversationId)).entries.get(id)
    return entry?.kind === "card" ? entry.state.status : undefined
  }

  /** The roster snapshot a fresh client (another device) gets. */
  const rosterElsewhere = async () => {
    const other = await connectRpc(brain)
    const watch = other.watchRoster()
    try {
      return await eventually(
        async () => watch.state(),
        (s) => s.bots.size > 0,
        { label: "another device's roster" },
      )
    } finally {
      await watch.stop()
      await other.close()
    }
  }
  const inboxElsewhere = async () => [...(await rosterElsewhere()).inbox.keys()]
  /** Iris's chat as another device's sidebar counts it: what waits on the owner there. */
  const waitingElsewhere = async () =>
    (await rosterElsewhere()).conversations.get(iris.directConversationId)?.pendingRequestCount

  /** Iris's chat row in the sidebar, while it flags that the chat needs the owner. */
  const flagged = () => app.page.locator(`[data-row="${iris.id}"][data-status="attention"]`)

  beforeAll(async () => {
    brain = await startBrain()
    browser = await launchBrowser()
    rpc = await connectRpc(brain)
    iris = await rpc.call((c) =>
      c["bots.create"]({ name: "Iris", harness: { kind: "fake" }, clientNonce: "e2e-inbox-iris", introduce: false }),
    )
    app = await openApp(browser, brain, { theme: "light", route: "#/inbox", context: { deviceScaleFactor: 2 } })
    await app.page.getByTestId("inbox-view").waitFor()
  }, 60_000)

  afterAll(async () => {
    await app?.context.close()
    await rpc?.close()
    await browser?.close()
    await brain?.stop()
  })

  test("a card shows up live, and leaves live when it's answered on another device", async () => {
    await app.page.getByTestId("inbox-empty").waitFor()
    await app.shot("e2e-inbox-live-1-empty")
    const id = await decision("Roll 2.0.22 out to everyone?")
    await row(id).waitFor()
    expect(await app.page.getByRole("heading", { name: "Inbox" }).count()).toBe(1)
    expect(await app.page.getByTestId("inbox-entry").textContent()).toContain("1")
    await app.shot("e2e-inbox-live-2-appeared")
    await rpc.call((c) => c["cards.act"]({ entryId: id, actionId: "hold", values: {} }))
    await row(id).waitFor({ state: "detached" })
    await app.page.getByTestId("inbox-empty").waitFor()
    await app.page.locator('[data-tab="closed"]').getByText("1").waitFor()
    await app.shot("e2e-inbox-live-3-answered-elsewhere")
  })

  test("an answer is held 5 seconds: Undo sends nothing; otherwise the Bot gets it", async () => {
    const id = await decision("Ship the search rollout?")
    await row(id).click()
    await app.page.getByTestId("inbox-item").waitFor()
    await app.shot("e2e-inbox-item")
    await app.page.keyboard.press("2")
    await app.page.getByTestId("inbox-flash").getByText("Undo").waitFor()
    await app.shot("e2e-inbox-held")
    await app.page.keyboard.press("z")
    await app.page.getByTestId("inbox-item").waitFor()
    await Bun.sleep(PAST_HOLD)
    expect(await cardStatus(id)).toBe("pending")

    await app.page.keyboard.press("1")
    await app.page.getByTestId("inbox-flash").getByText("Sent to").waitFor()
    expect(await cardStatus(id)).toBe("pending")
    await eventually(
      () => cardStatus(id),
      (s) => s === "resolved",
      { label: "the answer on the brain" },
    )
    expect(await inboxElsewhere()).not.toContain(id)
  }, 40_000)

  test("Done is stored: off after a reload and on another device, still waiting in its chat", async () => {
    const id = await decision("Archive last quarter's builds?")
    const kept = await decision("Rotate the staging keys?")
    await row(id).waitFor()
    await row(kept).waitFor()
    await row(id).click()
    await app.page.getByTestId("inbox-done").click()
    await app.page.getByTestId("inbox-flash").getByText("Marked done").waitFor()
    await Bun.sleep(PAST_HOLD)
    await eventually(inboxElsewhere, (ids) => !ids.includes(id) && ids.includes(kept), {
      label: "the dismissal on another device",
    })
    await app.page.reload()
    await row(kept).waitFor()
    expect(await row(id).count()).toBe(0)
    expect(await cardStatus(id)).toBe("pending")
    await app.shot("e2e-inbox-done-after-reload")
    expect(app.errors).toEqual([])
  }, 60_000)

  test("Done also clears the chat's needs-you flag, here and on another device; Undo keeps it", async () => {
    for (const itemId of await inboxElsewhere()) await rpc.call((c) => c["inbox.dismiss"]({ itemId }))
    await flagged().waitFor({ state: "detached" })
    const id = await decision("Bump the CDN cache TTL to a day?")
    await flagged().waitFor()
    await row(id).click()
    await app.page.getByTestId("inbox-done").click()
    await app.page.getByTestId("inbox-flash").getByText("Undo").waitFor()
    await app.page.keyboard.press("z")
    await app.page.getByTestId("inbox-item").waitFor()
    await Bun.sleep(PAST_HOLD)
    expect(await flagged().count()).toBe(1)
    expect(await waitingElsewhere()).toBe(1)

    await app.page.getByTestId("inbox-done").click()
    await flagged().waitFor({ state: "detached", timeout: PAST_HOLD + 5_000 })
    expect(await waitingElsewhere()).toBe(0)
    await app.shot("e2e-inbox-done-chat-unflagged")
    await app.page.reload()
    await app.page.locator(`[data-row="${iris.id}"]`).waitFor()
    expect(await flagged().count()).toBe(0)
    // answered in its chat after Done: the chat stays unflagged
    await rpc.call((c) => c["cards.act"]({ entryId: id, actionId: "hold", values: {} }))
    await eventually(
      () => cardStatus(id),
      (s) => s === "resolved",
      { label: "the answer on the brain" },
    )
    expect(await flagged().count()).toBe(0)
    expect(await waitingElsewhere()).toBe(0)
    expect(app.errors).toEqual([])
  }, 60_000)
})
