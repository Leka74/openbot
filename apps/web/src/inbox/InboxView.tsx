// "Needs you" (`#/inbox`): everything waiting on the owner across every Bot and group chat, the work
// in progress, and what was closed this session. One full-width list; opening an item shows it as a
// document, answered in place with the chat's own cards and driven from the keyboard. Answering moves
// on to the next item, and the answer is held for a few seconds first, so Z can take it back before
// the Bot sees it.
import { useAtom, useAtomSet } from "@effect/atom-react"
import { Exit } from "effect"
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { Bot, ConversationId, EntryId } from "@openbot/contracts"
import { buildInbox, inboxFilters, type NeedsYouRow } from "@openbot/app-model"
import { sendMessageAtom } from "@openbot/client"
import { KeyBadge, cn } from "@openbot/ui"
import { type AnswerGate } from "../cards/answerGate.ts"
import { useRoster } from "../app/data.ts"
import { useLayoutMode } from "../app/layout.ts"
import { useBackDismiss } from "../app/nav.ts"
import { type ClosedItem, inboxClosedAtom, inboxSeenAtom, useSelection } from "../app/uiState.ts"
import { useNow } from "../details/TasksTab.tsx"
import { InboxItem } from "./InboxItem.tsx"
import {
  ClosedList,
  InProgressList,
  type InboxTab,
  ListHeader,
  NeedsYouList,
  NothingNeedsYou,
  Tabs,
} from "./InboxList.tsx"

/** Surfaces on top of the view (dialogs, menus): the inbox keys stay theirs. */
const OVERLAYS = '[role="dialog"], [role="menu"], [role="listbox"]'
/** How long an answer is held (and Undo offered) before it is sent. */
const UNDO_MS = 5_000

interface Notice {
  readonly text: ReactNode
  /** O: back to the chat the answer went to. */
  readonly back?: () => void
  /** Z: take it back. */
  readonly undo?: () => void
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable)

/** The open card's action buttons (number keys) and its primary one (Cmd/Ctrl+Enter). */
const actionsIn = (root: HTMLElement | null): ReadonlyArray<HTMLButtonElement> =>
  root === null ? [] : [...root.querySelectorAll<HTMLButtonElement>("[data-card-actions] button:not(:disabled)")]
const primaryIn = (root: HTMLElement | null): HTMLButtonElement | undefined =>
  actionsIn(root).find((b) => b.dataset.variant === "primary")

/** A card's send that failed: the item comes back. */
const failed = (result: unknown): boolean => {
  if (Exit.isExit(result)) return Exit.isFailure(result)
  return typeof result === "object" && result !== null && "ok" in result && result.ok === false
}

/** "Sent to Release Engineer", "Sent to Dana Whitfield on Slack", "Discarded the draft to Dana Whitfield". */
const sentText = (row: NeedsYouRow, label: string | undefined): ReactNode => {
  const card = row.item.entry.card
  if (card.type === "slack-draft" && label === "Discard") return <>Discarded the draft to {card.to}</>
  if (card.type === "slack-draft")
    return (
      <>
        Sent to <strong className="font-medium">{card.to}</strong> on Slack
      </>
    )
  return (
    <>
      Sent to <strong className="font-medium">{row.bot?.name ?? "the Bot"}</strong>
    </>
  )
}

export function InboxView({ onClose }: { readonly onClose: () => void }): ReactNode {
  const roster = useRoster()
  const { select } = useSelection()
  const phone = useLayoutMode() === "phone"
  const send = useAtomSet(sendMessageAtom)
  const now = useNow(true)
  const [tab, setTab] = useState<InboxTab>("needs")
  const [filter, setFilter] = useState<string | undefined>(undefined)
  const [later, setLater] = useState<ReadonlyArray<string>>([])
  const [closed, setClosed] = useAtom(inboxClosedAtom)
  const [seen, setSeen] = useAtom(inboxSeenAtom)
  const inbox = useMemo(() => buildInbox(roster.state, later), [roster.state, later])
  const waiting = useMemo(() => inbox.needsYou.filter((r) => !closed.has(r.id)), [inbox, closed])
  const tabRows = (): ReadonlyArray<{ readonly bot: Bot | undefined }> => {
    if (tab === "progress") return inbox.happening
    if (tab === "closed") return [...closed.values()].map((c) => c.row)
    return waiting
  }
  const filters = inboxFilters(tabRows())
  if (filter !== undefined && !filters.some((f) => f.key === filter)) setFilter(undefined)
  const shown = (bot: Bot | undefined) => filter === undefined || bot?.id === filter
  const rows = waiting.filter((r) => shown(r.bot))
  const closedItems = [...closed.values()].filter((c) => shown(c.row.bot)).sort((a, b) => b.at - a.at)
  const [currentId, setCurrentId] = useState<string | undefined>(undefined)
  /** The list shows its cursor once the keyboard moves it. */
  const [keyed, setKeyed] = useState(false)
  /** An item is open (as a document) rather than the list. */
  const [opened, setOpened] = useState(false)
  const [lastOpened, setLastOpened] = useState<string | undefined>(undefined)
  const [notice, setNotice] = useState<Notice | undefined>(undefined)

  const close = (row: NeedsYouRow, outcome: string) =>
    setClosed((items) => new Map(items).set(row.id, { row, outcome, at: Date.now() }))
  const reopen = (id: string) =>
    setClosed((items) => {
      const next = new Map(items)
      next.delete(id)
      return next
    })

  // The open item left the list (answered here or anywhere else): move on to the one that took its place.
  const [last, setLast] = useState<{ readonly row: NeedsYouRow; readonly index: number } | undefined>(undefined)
  const found = rows.findIndex((r) => r.id === currentId)
  const index = found >= 0 || rows.length === 0 ? found : Math.min(last?.index ?? 0, rows.length - 1)
  const current = index < 0 ? undefined : rows[index]
  if (current?.id !== last?.row.id || index !== (last?.index ?? -1)) {
    if (opened && last !== undefined && !closed.has(last.row.id) && !waiting.some((r) => r.id === last.row.id)) {
      const row = last.row
      setNotice({ text: <>Closed in its chat: {row.title}</>, back: () => openChat(row.conversationId, row.entryId) })
    }
    if (current === undefined) setOpened(false)
    setLast(current === undefined ? undefined : { row: current, index })
    setCurrentId(current?.id)
  }
  useEffect(() => {
    if (notice === undefined) return
    const t = setTimeout(() => setNotice(undefined), UNDO_MS)
    return () => clearTimeout(t)
  }, [notice])

  // Items answered, sent or expired elsewhere go to Closed too.
  const before = useRef(inbox.needsYou)
  useEffect(() => {
    const ids = new Set(inbox.needsYou.map((r) => r.id))
    const gone = before.current.filter((r) => !ids.has(r.id) && !closed.has(r.id))
    before.current = inbox.needsYou
    if (gone.length > 0)
      setClosed((items) => {
        const next = new Map(items)
        for (const row of gone) next.set(row.id, { row, outcome: "Closed in its chat", at: Date.now() })
        return next
      })
  }, [inbox.needsYou]) // eslint-disable-line react-hooks/exhaustive-deps

  const open = (row: NeedsYouRow) => {
    setCurrentId(row.id)
    setOpened(true)
    setLastOpened(row.id)
    if (!seen.has(row.id)) setSeen((ids) => new Set(ids).add(row.id))
  }
  useEffect(() => {
    if (opened && current !== undefined && !seen.has(current.id)) setSeen((ids) => new Set(ids).add(current.id))
  }, [opened, current, seen, setSeen])
  const move = (by: number) => {
    const next = rows[index + by]
    if (next !== undefined) setCurrentId(next.id)
    setKeyed(true)
  }
  const openChat = (conversationId: ConversationId | undefined, entryId?: EntryId) => {
    if (conversationId !== undefined) select(conversationId, { entryId })
  }
  const putOff = (row: NeedsYouRow) => {
    setLater((l) => [...l.filter((id) => id !== row.id), row.id])
    setCurrentId(rows[index + 1]?.id ?? row.id)
    setNotice({
      text: "Moved to the end",
      undo: () => {
        setLater((l) => l.filter((id) => id !== row.id))
        setCurrentId(row.id)
        setNotice(undefined)
      },
    })
  }
  const markDone = (row: NeedsYouRow) => {
    close(row, "Marked done")
    setNotice({
      text: "Marked done",
      undo: () => {
        reopen(row.id)
        setCurrentId(row.id)
        setTab("needs")
        setOpened(true)
        setNotice(undefined)
      },
    })
  }
  const sendTo = (bot: Bot, conversationId: ConversationId, text: string) => {
    const group = roster.state.conversations.get(conversationId)?.kind === "group"
    send({ conversationId, text, ...(group ? { addressedBotIds: [bot.id] } : {}) })
    setNotice({
      text: (
        <>
          Sent to <strong className="font-medium">{bot.name}</strong>
        </>
      ),
      back: () => openChat(conversationId),
    })
  }
  useBackDismiss(opened && phone, () => setOpened(false), "inbox-item")

  // An answer waits UNDO_MS before it goes, so it can be taken back while the Bot hasn't seen it. A
  // second answer, leaving the view or closing the page sends the held one at once.
  const holding = useRef<{ readonly send: () => void } | undefined>(undefined)
  const pressed = useRef<string | undefined>(undefined)
  const hold =
    (row: NeedsYouRow): AnswerGate =>
    (sendAnswer) => {
      holding.current?.send()
      const label = pressed.current
      pressed.current = undefined
      return new Promise((resolve) => {
        const sendNow = () => {
          clearTimeout(timer)
          holding.current = undefined
          void sendAnswer().then((result) => {
            if (failed(result)) {
              reopen(row.id)
              setNotice({ text: <>Not sent: {row.title}</>, back: () => openChat(row.conversationId, row.entryId) })
            }
            resolve(result)
          })
        }
        const undo = () => {
          clearTimeout(timer)
          holding.current = undefined
          reopen(row.id)
          setCurrentId(row.id)
          setTab("needs")
          setOpened(true)
          setNotice(undefined)
          resolve(undefined)
        }
        const timer = setTimeout(sendNow, UNDO_MS)
        holding.current = { send: sendNow }
        close(row, label ?? "Answered")
        setNotice({ text: sentText(row, label), back: () => openChat(row.conversationId, row.entryId), undo })
      })
    }
  useEffect(() => {
    const flush = () => holding.current?.send()
    window.addEventListener("pagehide", flush)
    return () => {
      window.removeEventListener("pagehide", flush)
      flush()
    }
  }, [])

  // Keys. List: ↑↓ / K J move, Enter opens. Item: ↑↓ / K J move, number keys press the card's
  // choices, Cmd/Ctrl+Enter its recommended one, R replies, Esc goes back to the list. Both: E marks
  // done, L puts off, O opens the chat (Back to it right after an answer), Z undoes.
  const cardRef = useRef<HTMLDivElement>(null)
  const replyRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector(OVERLAYS)) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key === "Enter" && opened) {
        const primary = primaryIn(cardRef.current)
        if (primary) {
          e.preventDefault()
          primary.click()
        }
        return
      }
      if (mod || e.altKey || typing(e.target)) return
      const key = e.key.toLowerCase()
      const digit = Number(e.key)
      const onNeeds = tab === "needs" && current !== undefined
      if (key === "z" && notice?.undo) notice.undo()
      else if (key === "o" && notice?.back) notice.back()
      else if ((key === "arrowdown" || key === "j") && onNeeds) move(1)
      else if ((key === "arrowup" || key === "k") && onNeeds) move(-1)
      else if (key === "enter" && onNeeds && !opened) open(current)
      else if (key === "o" && onNeeds) openChat(current.conversationId, current.entryId)
      else if (key === "e" && onNeeds) markDone(current)
      else if (key === "l" && onNeeds && rows.length > 1) putOff(current)
      else if (key === "r" && opened) replyRef.current?.focus()
      else if (opened && digit >= 1 && digit <= 9 && e.key.length === 1) actionsIn(cardRef.current)[digit - 1]?.click()
      else return
      e.preventDefault()
    }
    // Esc first: out of a text box, then from an item back to the list, before the app closes the view.
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(OVERLAYS)) return
      if (typing(e.target)) (e.target as HTMLElement).blur()
      else if (opened) setOpened(false)
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener("keydown", on)
    window.addEventListener("keydown", onEscape, true)
    return () => {
      window.removeEventListener("keydown", on)
      window.removeEventListener("keydown", onEscape, true)
    }
  })

  // The open card takes the focus, so its own keys work too (a question's A, B, C).
  useLayoutEffect(() => {
    if (!opened || current === undefined) return
    const root = cardRef.current
    const target = root?.querySelector<HTMLElement>("[data-card][tabindex]") ?? root
    target?.focus({ preventScroll: true })
  }, [opened, current?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const lastBot = useMemo(() => {
    const direct = [...roster.state.conversations.values()]
      .filter((c) => c.kind === "direct" && !c.hiddenFromSidebar)
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0]
    return roster.bots.find((b) => b.directConversationId === direct?.id) ?? roster.bots[0]
  }, [roster.state.conversations, roster.bots])

  const counts = { needs: waiting.length, progress: inbox.happening.length, closed: closed.size }
  const list = (
    <>
      <ListHeader
        phone={phone}
        onBack={onClose}
        onForward={
          lastOpened !== undefined && rows.some((r) => r.id === lastOpened)
            ? () => open(rows.find((r) => r.id === lastOpened)!)
            : undefined
        }
      />
      <Tabs
        tab={tab}
        counts={counts}
        filters={filters}
        filter={filter}
        phone={phone}
        onTab={setTab}
        onFilter={setFilter}
      />
      <div className={cn("min-h-0 flex-1 overflow-y-auto scrollbar-thin", !phone && "px-6")} data-testid="inbox-list">
        {tab === "needs" && rows.length > 0 && (
          <NeedsYouList
            rows={rows}
            seen={seen}
            cursor={keyed ? currentId : undefined}
            phone={phone}
            now={now}
            onOpen={open}
          />
        )}
        {tab === "needs" && rows.length === 0 && (
          <NothingNeedsYou
            bots={roster.bots.filter((b) => !b.hidden)}
            initialBot={lastBot}
            phone={phone}
            autoFocus={!phone && notice?.undo === undefined}
            onSend={(bot, text) => sendTo(bot, bot.directConversationId, text)}
          />
        )}
        {tab === "progress" && (
          <InProgressList
            rows={inbox.happening.filter((r) => shown(r.bot))}
            phone={phone}
            onOpen={(r) => openChat(r.conversationId)}
          />
        )}
        {tab === "closed" && (
          <ClosedList
            items={closedItems}
            phone={phone}
            now={now}
            onOpen={(c: ClosedItem) => openChat(c.row.conversationId, c.row.entryId)}
          />
        )}
      </div>
    </>
  )

  return (
    <main className="relative flex h-full min-w-0 flex-col bg-chrome" aria-label="Needs you" data-testid="inbox-view">
      {opened && current ? (
        <InboxItem
          row={current}
          bots={roster.bots}
          gate={hold(current)}
          cardRef={cardRef}
          replyRef={replyRef}
          phone={phone}
          now={now}
          onPressed={(label) => {
            pressed.current = label
          }}
          actions={{
            onList: () => setOpened(false),
            onPrev: index > 0 ? () => move(-1) : undefined,
            onNext: index < rows.length - 1 ? () => move(1) : undefined,
            onDone: () => markDone(current),
            onLater: rows.length > 1 ? () => putOff(current) : undefined,
            onOpenChat: () => openChat(current.conversationId, current.entryId),
            onReply: (text) => {
              if (current.bot) sendTo(current.bot, current.conversationId, text)
            },
          }}
        />
      ) : (
        list
      )}
      {notice && <NoticeBar notice={notice} phone={phone} raised={opened} />}
    </main>
  )
}

/** "● Sent to Release Engineer   O Back   Z Undo", bottom centre, for UNDO_MS. */
function NoticeBar({
  notice,
  phone,
  raised,
}: {
  readonly notice: Notice
  readonly phone: boolean
  /** Over an item: above its Reply box. */
  readonly raised: boolean
}): ReactNode {
  const action = (key: string, label: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      className="flex shrink-0 items-center gap-1.5 text-fg-secondary transition-colors hover:text-fg"
    >
      {!phone && <KeyBadge>{key}</KeyBadge>}
      {label}
    </button>
  )
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-x-0 z-10 flex justify-center px-4",
        raised ? "bottom-[calc(96px+env(safe-area-inset-bottom))]" : "bottom-[calc(24px+env(safe-area-inset-bottom))]",
      )}
      data-testid="inbox-flash"
    >
      <div
        role="status"
        className="pointer-events-auto flex h-10 max-w-full animate-fade-in items-center gap-4 rounded-full bg-elevated ps-4 pe-5 text-sm text-fg shadow-popover"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="size-1.5 shrink-0 rounded-full bg-warn" />
          <span className="truncate">{notice.text}</span>
        </span>
        {notice.back && action("O", "Back", notice.back)}
        {notice.undo && action("Z", "Undo", notice.undo)}
      </div>
    </div>
  )
}
