// "Needs you" (`#/inbox`): everything waiting on the owner across every Bot and group chat, answered
// in place with the chat's own cards, and "What's happening": the work running right now. On a
// desktop the list and the open item sit side by side and the keyboard drives it; on a tablet or a
// phone the list opens one item at a time. Answering an item moves on to the next one, and the
// answer is held for a few seconds first, so Z can take it back before the Bot sees it.
import { useAtom } from "@effect/atom-react"
import { Check, ChevronDown, ChevronLeft, ChevronUp, Clock, MessageSquare, X } from "lucide-react"
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { ConversationId, EntryId } from "@openbot/contracts"
import { buildInbox, formatListTime, type HappeningRow, type NeedsYouRow } from "@openbot/app-model"
import { Avatar, IconButton, Icon, KeyBadge, PillButton, StatusPill, Toast, cn } from "@openbot/ui"
import { type AnswerGate, AnswerGateContext } from "../cards/answerGate.ts"
import { CardView } from "../cards/Cards.tsx"
import { useRoster } from "../app/data.ts"
import { useLayoutMode } from "../app/layout.ts"
import { useBackDismiss } from "../app/nav.ts"
import { inboxAnsweredAtom, useSelection } from "../app/uiState.ts"
import { formatElapsed, useNow } from "../details/TasksTab.tsx"
import { modKey } from "../palette/SearchPalette.tsx"

/** Surfaces on top of the view (dialogs, menus): the inbox keys stay theirs. */
const OVERLAYS = '[role="dialog"], [role="menu"], [role="listbox"]'
/** How long an answer is held (and Undo offered) before it is sent. */
const UNDO_MS = 5_000
const KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"

type Flash = { readonly text: string; readonly undo?: () => void }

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
const labelOf = (button: HTMLButtonElement): string => button.textContent?.trim() ?? ""

export function InboxView({ onClose }: { readonly onClose: () => void }): ReactNode {
  const roster = useRoster()
  const { select } = useSelection()
  const mode = useLayoutMode()
  const split = mode === "desktop"
  const [later, setLater] = useState<ReadonlyArray<string>>([])
  const [answered, setAnswered] = useAtom(inboxAnsweredAtom)
  const inbox = useMemo(() => buildInbox(roster.state, later), [roster.state, later])
  const rows = useMemo(() => inbox.needsYou.filter((r) => !answered.has(r.id)), [inbox, answered])
  const [currentId, setCurrentId] = useState<string | undefined>(undefined)
  /** Tablet and phone: the item open on its own screen. */
  const [opened, setOpened] = useState(false)
  const [flash, setFlash] = useState<Flash | undefined>(undefined)

  // The open item left the list (answered here or anywhere else): move on to the one that took its place.
  // An answer given here brings its own notice, with Undo.
  const [last, setLast] = useState<{ readonly row: NeedsYouRow; readonly index: number } | undefined>(undefined)
  const found = rows.findIndex((r) => r.id === currentId)
  const index = found >= 0 || rows.length === 0 ? found : Math.min(last?.index ?? 0, rows.length - 1)
  const current = index < 0 ? undefined : rows[index]
  if (current?.id !== last?.row.id || index !== (last?.index ?? -1)) {
    if (last !== undefined && !answered.has(last.row.id) && !rows.some((r) => r.id === last.row.id))
      setFlash({ text: `Done: ${last.row.title}` })
    if (current === undefined) setOpened(false)
    setLast(current === undefined ? undefined : { row: current, index })
    setCurrentId(current?.id)
  }
  useEffect(() => {
    if (flash === undefined) return
    const t = setTimeout(() => setFlash(undefined), UNDO_MS)
    return () => clearTimeout(t)
  }, [flash])

  const show = (row: NeedsYouRow) => {
    setCurrentId(row.id)
    if (!split) setOpened(true)
  }
  const move = (by: number) => {
    const next = rows[index + by]
    if (next !== undefined) setCurrentId(next.id)
  }
  const openChat = (conversationId: ConversationId | undefined, entryId?: EntryId) => {
    if (conversationId !== undefined) select(conversationId, { entryId })
  }
  const putOff = (row: NeedsYouRow) => {
    setLater((l) => [...l.filter((id) => id !== row.id), row.id])
    const next = rows[index + 1]
    setCurrentId(next?.id ?? row.id)
    setFlash({
      text: "Moved to the end",
      undo: () => {
        setLater((l) => l.filter((id) => id !== row.id))
        setCurrentId(row.id)
        setFlash(undefined)
      },
    })
  }
  useBackDismiss(opened && !split, () => setOpened(false), "inbox-item")

  // An answer waits UNDO_MS before it goes, so it can be taken back while the Bot hasn't seen it. A
  // second answer, leaving the view or closing the page sends the held one at once.
  const holding = useRef<{ readonly send: () => void } | undefined>(undefined)
  const forget = (id: string) =>
    setAnswered((ids) => {
      const next = new Set(ids)
      next.delete(id)
      return next
    })
  const hold =
    (row: NeedsYouRow): AnswerGate =>
    (send) => {
      holding.current?.send()
      return new Promise((resolve) => {
        const sendNow = () => {
          clearTimeout(timer)
          holding.current = undefined
          void send()
            .then(resolve)
            .finally(() => forget(row.id))
        }
        const undo = () => {
          clearTimeout(timer)
          holding.current = undefined
          forget(row.id)
          setCurrentId(row.id)
          if (!split) setOpened(true)
          setFlash(undefined)
          resolve(undefined)
        }
        const timer = setTimeout(sendNow, UNDO_MS)
        holding.current = { send: sendNow }
        setAnswered((ids) => new Set(ids).add(row.id))
        setFlash({ text: `Done: ${row.title}`, undo })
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

  // Keys (desktop, or an item open on its own screen): ↑↓ / K J move, number keys press the card's
  // actions, Cmd/Ctrl+Enter its primary one, O opens the chat, L puts it off, Z undoes an answer or a Later.
  const cardRef = useRef<HTMLDivElement>(null)
  const keysOn = split || opened
  useEffect(() => {
    if (!keysOn) return
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector(OVERLAYS)) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key === "Enter") {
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
      if (key === "arrowdown" || key === "j") move(1)
      else if (key === "arrowup" || key === "k") move(-1)
      else if (key === "o" && current) openChat(current.conversationId, current.entryId)
      else if (key === "l" && current && rows.length > 1) putOff(current)
      else if (key === "z" && flash?.undo) flash.undo()
      else if (digit >= 1 && digit <= 9 && e.key.length === 1) actionsIn(cardRef.current)[digit - 1]?.click()
      else return
      e.preventDefault()
    }
    window.addEventListener("keydown", on)
    return () => window.removeEventListener("keydown", on)
  })

  // The open card takes the focus, so its own keys work too (a question's A, B, C).
  useLayoutEffect(() => {
    if (!keysOn || current === undefined) return
    const root = cardRef.current
    const target = root?.querySelector<HTMLElement>("[data-card][tabindex]") ?? root
    target?.focus({ preventScroll: true })
  }, [keysOn, current?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const header = (
    <div
      className={cn(
        "flex shrink-0 items-center gap-2 px-4",
        mode === "phone" ? "h-[calc(56px+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)]" : "h-[60px]",
      )}
    >
      {mode === "phone" && <IconButton icon={ChevronLeft} label="Back" size={44} className="-ms-2" onClick={onClose} />}
      <h1 className="text-lg font-medium text-fg">Needs you</h1>
      {rows.length > 0 && <span className="text-lg text-fg-tertiary tabular-nums">{rows.length}</span>}
      <span className="flex-1" />
      {mode !== "phone" && (
        <IconButton icon={X} label="Close" size={36} className="-me-2" onClick={onClose} data-testid="inbox-close" />
      )}
    </div>
  )

  const list = (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin" data-testid="inbox-list">
      <div
        className={cn("flex flex-col pb-6", split && rows.length > 0 ? "px-2" : "mx-auto w-full max-w-[680px] px-2.5")}
      >
        {rows.length === 0 ? (
          <NothingNeedsYou />
        ) : (
          rows.map((row) => (
            <NeedsYouListRow
              key={row.id}
              row={row}
              current={split && row.id === current?.id}
              phone={mode === "phone"}
              onOpen={() => show(row)}
            />
          ))
        )}
        {inbox.happening.length > 0 && <Happening rows={inbox.happening} onOpen={openChat} />}
      </div>
    </div>
  )

  const item = current && (
    <ItemPane
      row={current}
      position={`${index + 1} of ${rows.length}`}
      gate={hold(current)}
      undo={flash?.undo !== undefined}
      cardRef={cardRef}
      split={split}
      onPrev={index > 0 ? () => move(-1) : undefined}
      onNext={index < rows.length - 1 ? () => move(1) : undefined}
      onBack={() => setOpened(false)}
      onOpenChat={() => openChat(current.conversationId, current.entryId)}
      onLater={rows.length > 1 ? () => putOff(current) : undefined}
    />
  )

  return (
    <main className="relative flex h-full min-w-0 flex-col bg-chrome" aria-label="Needs you" data-testid="inbox-view">
      {split ? (
        <>
          {header}
          {rows.length === 0 ? (
            list
          ) : (
            <div className="flex min-h-0 flex-1">
              <div className="flex w-[360px] shrink-0 flex-col border-e border-line-tertiary">{list}</div>
              <div className="flex min-w-0 flex-1 flex-col">{item}</div>
            </div>
          )}
        </>
      ) : opened && item ? (
        item
      ) : (
        <>
          {header}
          {list}
        </>
      )}
      {flash && (
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 z-10 flex justify-center px-4",
            split ? "bottom-16" : "bottom-[calc(20px+env(safe-area-inset-bottom))]",
            split && rows.length > 0 && "start-[360px]",
          )}
          data-testid="inbox-flash"
        >
          <div className="max-w-[min(480px,100%)]">
            <Toast
              title={<span className="block truncate">{flash.text}</span>}
              icon={Check}
              tone="success"
              {...(flash.undo ? { action: { label: "Undo", onClick: flash.undo } } : {})}
            />
          </div>
        </div>
      )}
    </main>
  )
}

function NeedsYouListRow({
  row,
  current,
  phone,
  onOpen,
}: {
  readonly row: NeedsYouRow
  readonly current: boolean
  readonly phone: boolean
  readonly onOpen: () => void
}): ReactNode {
  return (
    <button
      type="button"
      aria-current={current ? "true" : undefined}
      onClick={onOpen}
      data-inbox-item={row.id}
      className={cn(
        "flex w-full min-w-0 items-start gap-3 text-start transition-colors duration-100 hover:bg-hover aria-[current=true]:bg-active",
        phone ? "rounded-2xl px-2 py-3 active:bg-active" : "rounded-xl px-2.5 py-2.5",
      )}
    >
      <Avatar shape={row.bot?.avatar.shape} color={row.bot?.avatar.color} size={phone ? 40 : 32} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-fg-tertiary">
          <span className="truncate font-medium text-fg-secondary">{row.bot?.name ?? "A Bot"}</span>
          {row.where && (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{row.where}</span>
            </>
          )}
          <span className="ms-auto shrink-0 ps-2 tabular-nums">{formatListTime(row.at)}</span>
        </span>
        <span className={cn("line-clamp-2 text-fg", phone ? "text-[15px] leading-5" : "text-sm")}>{row.title}</span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
          <KindPill row={row} />
          {row.preview && <span className="truncate text-xs text-fg-tertiary">{row.preview}</span>}
        </span>
      </span>
    </button>
  )
}

function KindPill({ row }: { readonly row: NeedsYouRow }): ReactNode {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-1.5 text-2xs leading-4",
        row.blocking ? "bg-warn-soft text-warn-fg" : "bg-secondary text-fg-secondary",
      )}
      title={row.blocking ? `${row.bot?.name ?? "The Bot"} is paused until you answer` : undefined}
    >
      {row.label}
    </span>
  )
}

function Happening({
  rows,
  onOpen,
}: {
  readonly rows: ReadonlyArray<HappeningRow>
  readonly onOpen: (conversationId: ConversationId | undefined) => void
}): ReactNode {
  const now = useNow(true)
  return (
    <section aria-label="What's happening" className="mt-4">
      <h2 className="flex h-8 items-center gap-1.5 px-3 text-xs text-fg-secondary">
        What's happening
        <span className="text-fg-tertiary tabular-nums">{rows.length}</span>
      </h2>
      {rows.map((row) => (
        <HappeningListRow key={row.key} row={row} now={now} onOpen={() => onOpen(row.conversationId)} />
      ))}
    </section>
  )
}

function HappeningListRow({
  row,
  now,
  onOpen,
}: {
  readonly row: HappeningRow
  readonly now: number
  readonly onOpen: () => void
}): ReactNode {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-happening={row.key}
      className="flex w-full min-w-0 items-center gap-3 rounded-xl px-2.5 py-2 text-start transition-colors duration-100 hover:bg-hover"
    >
      <Avatar
        shape={row.bot?.avatar.shape}
        color={row.bot?.avatar.color}
        size={28}
        working={row.detail !== "Queued"}
        expression="inspecting"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-fg">{row.title}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-fg-tertiary">
          <span className="truncate">
            {row.bot?.name ?? "A Bot"} · {row.detail}
          </span>
          <span className="ms-auto shrink-0 ps-2 tabular-nums">{formatElapsed(now - row.since)}</span>
        </span>
      </span>
    </button>
  )
}

function ItemPane({
  row,
  position,
  gate,
  undo,
  cardRef,
  split,
  onPrev,
  onNext,
  onBack,
  onOpenChat,
  onLater,
}: {
  readonly row: NeedsYouRow
  readonly position: string
  /** How the open card's answer is sent: held, so it can be undone. */
  readonly gate: AnswerGate
  readonly undo: boolean
  readonly cardRef: RefObject<HTMLDivElement | null>
  readonly split: boolean
  readonly onPrev: (() => void) | undefined
  readonly onNext: (() => void) | undefined
  readonly onBack: () => void
  readonly onOpenChat: () => void
  readonly onLater: (() => void) | undefined
}): ReactNode {
  const mode = useLayoutMode()
  const card = row.item.entry.card
  // The key hints follow the card's buttons as they enable (a form filled in) or change.
  const [hints, setHints] = useState<{ readonly actions: ReadonlyArray<string>; readonly primary?: string }>({
    actions: [],
  })
  useLayoutEffect(() => {
    const root = cardRef.current
    if (root === null) return
    const read = () => {
      const primary = primaryIn(root)
      setHints({ actions: actionsIn(root).map(labelOf), ...(primary ? { primary: labelOf(primary) } : {}) })
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] })
    return () => observer.disconnect()
  }, [row.id, cardRef])
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="inbox-item">
      <div
        className={cn(
          "flex shrink-0 items-center gap-1",
          split ? "ps-4 pe-5" : "px-4",
          mode === "phone" ? "h-[calc(56px+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)]" : "h-[60px]",
        )}
      >
        {!split && <IconButton icon={ChevronLeft} label="Back" size={44} className="-ms-2" onClick={onBack} />}
        <span className="px-1 text-sm text-fg-tertiary tabular-nums" data-testid="inbox-position">
          {position}
        </span>
        <IconButton
          icon={ChevronUp}
          label="Previous"
          title="Previous (K)"
          size={28}
          disabled={!onPrev}
          onClick={onPrev}
        />
        <IconButton icon={ChevronDown} label="Next" title="Next (J)" size={28} disabled={!onNext} onClick={onNext} />
        <span className="flex-1" />
        {onLater && (
          <PillButton size="sm" variant="ghost" leadingIcon={Clock} title="Later (L)" onClick={onLater}>
            Later
          </PillButton>
        )}
        <PillButton size="sm" leadingIcon={MessageSquare} title="Open the chat (O)" onClick={onOpenChat}>
          Open chat
        </PillButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <div className={cn("mx-auto flex w-full max-w-[640px] flex-col gap-4 pt-3 pb-8", split ? "px-6" : "px-4")}>
          <div className="flex items-center gap-3">
            <Avatar shape={row.bot?.avatar.shape} color={row.bot?.avatar.color} size={40} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-base font-medium text-fg">{row.bot?.name ?? "A Bot"}</span>
              <span className="truncate text-sm text-fg-secondary">
                {row.where ? `In ${row.where}` : "In your chat"} · {formatListTime(row.at)}
              </span>
            </div>
            {row.blocking && (
              <StatusPill tone="warn" dot>
                Paused until you answer
              </StatusPill>
            )}
          </div>
          <div ref={cardRef} tabIndex={-1} className="flex flex-col outline-none" data-inbox-card>
            <AnswerGateContext.Provider value={gate}>
              <CardView
                key={row.id}
                card={row.item.entry.card}
                state={row.item.entry.state}
                request={row.item.request}
                bot={row.bot}
                entryId={row.entryId}
                className="w-full max-w-none!"
              />
            </AnswerGateContext.Provider>
          </div>
        </div>
      </div>
      {split && (
        <KeyHints
          actions={hints.actions}
          primary={hints.primary}
          options={card.type === "question" ? (card.questions[0]?.options.length ?? 0) : 0}
          later={onLater !== undefined}
          undo={undo}
        />
      )}
    </div>
  )
}

function KeyHints({
  actions,
  primary,
  options,
  later,
  undo,
}: {
  readonly actions: ReadonlyArray<string>
  readonly primary: string | undefined
  /** A question's options, picked with their letter keys. */
  readonly options: number
  readonly later: boolean
  readonly undo: boolean
}): ReactNode {
  const hint = (keys: ReadonlyArray<string>, label: string) => (
    <span key={`${keys.join()}-${label}`} className="flex shrink-0 items-center gap-1.5">
      {keys.map((k) => (
        <KeyBadge key={k}>{k}</KeyBadge>
      ))}
      {label}
    </span>
  )
  return (
    <div
      className="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1.5 border-t border-line-tertiary px-4 py-2.5 text-xs text-fg-secondary"
      data-testid="inbox-keys"
    >
      {options > 0 && hint([options === 1 ? "A" : `A–${KEYS[options - 1]}`], "Answer")}
      {actions.map((label, i) => hint(label === primary ? [String(i + 1), `${modKey}↵`] : [String(i + 1)], label))}
      {hint(["↑↓"], "Move")}
      {hint(["O"], "Open chat")}
      {later && hint(["L"], "Later")}
      {undo && hint(["Z"], "Undo")}
    </div>
  )
}

function NothingNeedsYou(): ReactNode {
  return (
    <div className="flex flex-col items-center gap-2 px-6 pt-20 pb-10 text-center" data-testid="inbox-empty">
      <span className="mb-2 inline-flex size-14 items-center justify-center rounded-full bg-success-soft">
        <Icon icon={Check} size="xl" className="text-success-fg" />
      </span>
      <p className="text-lg font-medium text-fg">Nothing needs you</p>
      <p className="max-w-[340px] text-sm text-fg-secondary">
        When a Bot asks a question, wants an approval or drafts a reply for you, it shows up here.
      </p>
    </div>
  )
}
