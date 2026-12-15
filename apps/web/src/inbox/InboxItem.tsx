// One Inbox item, laid out like a document: the ask as the title, what led up to it, the card
// (answered right here), and a Reply box that writes to the Bot in that chat.
import { useAtomValue } from "@effect/atom-react"
import {
  ArrowUp,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Ellipsis,
  List,
  MessageSquare,
} from "lucide-react"
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useState,
} from "react"
import { emptyConversationState, transcriptOf, type Bot } from "@openbot/contracts"
import { askContext, formatAgo, type NeedsYouRow } from "@openbot/app-model"
import { conversationAtom } from "@openbot/client"
import { Avatar, IconButton, KeyBadge, Menu, MenuItem, StatusPill, cn } from "@openbot/ui"
import { type AnswerGate, AnswerGateContext } from "../cards/answerGate.ts"
import { CardView } from "../cards/Cards.tsx"
import { Markdown } from "../chat/Markdown.tsx"
import { valueOr } from "../app/data.ts"

/** The longest lead-in still set in bold as the ask; a longer one reads as plain text. */
const BOLD_LEAD = 280

export interface ItemActions {
  readonly onList: () => void
  readonly onPrev: (() => void) | undefined
  readonly onNext: (() => void) | undefined
  readonly onDone: () => void
  readonly onLater: (() => void) | undefined
  readonly onOpenChat: () => void
  readonly onReply: (text: string) => void
}

export function InboxItem({
  row,
  bots,
  gate,
  cardRef,
  replyRef,
  phone,
  now,
  actions,
  onPressed,
}: {
  readonly row: NeedsYouRow
  readonly bots: ReadonlyArray<Bot>
  /** How the card's answer is sent: held, so it can be undone. */
  readonly gate: AnswerGate
  readonly cardRef: RefObject<HTMLDivElement | null>
  readonly replyRef: RefObject<HTMLTextAreaElement | null>
  readonly phone: boolean
  readonly now: number
  readonly actions: ItemActions
  /** The label of the button pressed in the card (what the answer was). */
  readonly onPressed: (label: string | undefined) => void
}): ReactNode {
  const card = row.item.entry.card
  // Cards with a document layout lose their header (the title is the item's) and sit flat.
  const document = card.type === "ui" || card.type === "approval" || card.type === "form"
  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    const button = (e.target as HTMLElement).closest("button")
    if (button !== null) onPressed(button.dataset.label ?? button.textContent?.trim())
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="inbox-item">
      <ItemBar row={row} phone={phone} actions={actions} />
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <article
          className={cn(
            "mx-auto flex w-full max-w-[760px] flex-col",
            phone ? "gap-4 px-5 pt-5 pb-6" : "gap-5 px-10 pt-10 pb-8",
          )}
        >
          <div className="flex flex-col gap-2">
            <h1
              className={cn(
                "font-semibold tracking-tight break-words text-fg",
                phone ? "text-2xl" : "text-[30px] leading-9",
              )}
            >
              {row.title}
            </h1>
            <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-fg-tertiary">
              <Avatar shape={row.bot?.avatar.shape} color={row.bot?.avatar.color} size={18} />
              <span className="text-fg-secondary">{row.bot?.name ?? "A Bot"}</span>
              {row.where && <span>in {row.where}</span>}
              <span aria-hidden>·</span>
              <span>{formatAgo(row.at, now)}</span>
              {row.blocking && (
                <StatusPill tone="warn" dot className="ms-1 h-5 text-xs">
                  Paused until you answer
                </StatusPill>
              )}
            </p>
          </div>
          <Context row={row} bots={bots} />
          <div
            ref={cardRef}
            tabIndex={-1}
            className="flex flex-col outline-none"
            onClickCapture={onClickCapture}
            data-inbox-card
          >
            <AnswerGateContext.Provider value={gate}>
              <CardView
                key={row.id}
                card={card}
                state={row.item.entry.state}
                request={row.item.request}
                bot={row.bot}
                entryId={row.entryId}
                layout={document ? "document" : "card"}
                className={cn(
                  !document && "w-full max-w-none! rounded-2xl bg-transparent p-4 hairline border-line-secondary",
                )}
              />
            </AnswerGateContext.Provider>
          </div>
        </article>
      </div>
      <Reply bot={row.bot} replyRef={replyRef} phone={phone} onSend={actions.onReply} />
    </div>
  )
}

function ItemBar({
  row,
  phone,
  actions,
}: {
  readonly row: NeedsYouRow
  readonly phone: boolean
  readonly actions: ItemActions
}): ReactNode {
  const more = (
    <Menu
      label="More"
      align="end"
      trigger={(p) => (
        <button
          {...p}
          type="button"
          aria-label="More"
          title="More"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-icon-secondary hairline border-line-secondary transition-colors hover:bg-hover hover:text-icon aria-expanded:bg-hover"
        >
          <Ellipsis className="size-[18px]" />
        </button>
      )}
    >
      <MenuItem icon={MessageSquare} trailing={<KeyBadge>O</KeyBadge>} onSelect={actions.onOpenChat}>
        Open chat
      </MenuItem>
      {phone && (
        <MenuItem icon={CheckCheck} trailing={<KeyBadge>E</KeyBadge>} onSelect={actions.onDone}>
          Mark done
        </MenuItem>
      )}
      {phone && actions.onLater && (
        <MenuItem icon={Clock} trailing={<KeyBadge>L</KeyBadge>} onSelect={actions.onLater}>
          Later
        </MenuItem>
      )}
    </Menu>
  )
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1 border-b border-line-tertiary",
        phone ? "h-[calc(56px+env(safe-area-inset-top))] px-3 pt-[env(safe-area-inset-top)]" : "h-16 px-6",
      )}
    >
      {phone ? (
        <IconButton icon={ChevronLeft} label="Back" size={44} className="-ms-1" onClick={actions.onList} />
      ) : (
        <>
          <IconButton icon={List} label="Inbox" title="Inbox (Esc)" size={28} onClick={actions.onList} />
          <IconButton icon={ChevronLeft} label="Back" size={28} onClick={actions.onList} />
          <IconButton icon={ChevronRight} label="Forward" size={28} disabled />
        </>
      )}
      <nav
        aria-label="Breadcrumb"
        className="ms-2 flex min-w-0 flex-1 items-center gap-2.5 font-mono text-xs tracking-[0.08em] text-fg-tertiary uppercase"
      >
        {!phone && (
          <>
            <button type="button" onClick={actions.onList} className="shrink-0 uppercase hover:text-fg">
              Inbox
            </button>
            <span aria-hidden>/</span>
          </>
        )}
        <span className="truncate text-fg-secondary" data-testid="inbox-breadcrumb">
          {row.title}
        </span>
      </nav>
      <IconButton
        icon={ChevronUp}
        label="Previous"
        title="Previous (K)"
        size={28}
        disabled={!actions.onPrev}
        onClick={actions.onPrev}
      />
      <IconButton
        icon={ChevronDown}
        label="Next"
        title="Next (J)"
        size={28}
        disabled={!actions.onNext}
        onClick={actions.onNext}
      />
      {!phone && (
        <span className="ms-3 me-1 flex items-center gap-2">
          <RoundButton icon={CheckCheck} label="Mark done (E)" onClick={actions.onDone} testId="inbox-done" />
          <RoundButton icon={Clock} label="Later (L)" onClick={actions.onLater} testId="inbox-later" />
        </span>
      )}
      <span className={cn(phone ? "ms-1" : "ms-2")}>{more}</span>
    </div>
  )
}

function RoundButton({
  icon,
  label,
  onClick,
  testId,
}: {
  readonly icon: typeof Clock
  readonly label: string
  readonly onClick: (() => void) | undefined
  readonly testId: string
}): ReactNode {
  return (
    <IconButton
      icon={icon}
      label={label}
      size={36}
      disabled={!onClick}
      onClick={onClick}
      data-testid={testId}
      className="hairline border-line-secondary"
    />
  )
}

/** "Show N earlier messages", the owner's message the ask answers (quoted), then the ask in the Bot's words. */
function Context({ row, bots }: { readonly row: NeedsYouRow; readonly bots: ReadonlyArray<Bot> }): ReactNode {
  const result = useAtomValue(conversationAtom(row.conversationId))
  const entries = valueOr(result, emptyConversationState).entries
  const context = useMemo(() => askContext(transcriptOf({ entries }), row.entryId), [entries, row.entryId])
  const [expanded, setExpanded] = useState(false)
  const hidden = context.earlier.length - (context.trigger ? 1 : 0)
  const lead = context.lead.map((m) => m.text).join("\n\n")
  const nameOf = (botId: string) => bots.find((b) => b.id === botId)?.name ?? "A Bot"
  const noun = hidden === 1 ? "message" : "messages"
  return (
    <>
      {hidden > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="-mt-1 w-fit text-sm text-fg-secondary underline decoration-line-secondary underline-offset-4 transition-colors hover:text-fg"
          data-testid="inbox-earlier"
        >
          {expanded ? "Hide earlier messages" : `Show ${hidden} earlier ${noun}`}
        </button>
      )}
      {expanded
        ? context.earlier.map((m) =>
            m.role === "user" ? (
              <Quote key={m.id} text={m.text} bots={bots} />
            ) : (
              <div key={m.id} className="flex flex-col gap-1">
                {m.author.kind === "bot" && <span className="text-sm text-fg-tertiary">{nameOf(m.author.botId)}</span>}
                <Markdown text={m.text} bots={bots} className="text-lg text-fg-secondary" />
              </div>
            ),
          )
        : context.trigger && <Quote text={context.trigger.text} bots={bots} />}
      {lead && (
        <Markdown
          text={lead}
          bots={bots}
          className={cn("text-lg text-fg", lead.length <= BOLD_LEAD && "font-semibold")}
        />
      )}
    </>
  )
}

function Quote({ text, bots }: { readonly text: string; readonly bots: ReadonlyArray<Bot> }): ReactNode {
  return (
    <blockquote className="border-s-2 border-line-secondary ps-4 text-base text-fg-secondary">
      <Markdown text={text} bots={bots} />
    </blockquote>
  )
}

/** "Reply…": a normal message to the Bot, in the chat the item came from. */
function Reply({
  bot,
  replyRef,
  phone,
  onSend,
}: {
  readonly bot: Bot | undefined
  readonly replyRef: RefObject<HTMLTextAreaElement | null>
  readonly phone: boolean
  readonly onSend: (text: string) => void
}): ReactNode {
  const [text, setText] = useState("")
  const [focused, setFocused] = useState(false)
  useLayoutEffect(() => {
    const area = replyRef.current
    if (area === null) return
    area.style.height = "auto"
    area.style.height = `${Math.min(area.scrollHeight, 132)}px`
  }, [text, replyRef])
  const send = () => {
    if (text.trim() === "") return
    onSend(text.trim())
    setText("")
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && (!phone || e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      send()
    }
  }
  return (
    <div
      className={cn(
        "mx-auto w-full max-w-[760px] shrink-0",
        phone ? "px-3 pt-2 pb-[calc(10px+env(safe-area-inset-bottom))]" : "px-10 pt-2 pb-6",
      )}
    >
      <div className="flex items-end gap-2 rounded-2xl bg-elevated py-2 ps-4 pe-2 hairline border-line-secondary shadow-control transition-colors focus-within:border-line">
        <textarea
          ref={replyRef}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={`Reply to ${bot?.name ?? "the Bot"}…`}
          aria-label={`Reply to ${bot?.name ?? "the Bot"}`}
          data-testid="inbox-reply"
          className={cn(
            "min-h-7 flex-1 resize-none self-center bg-transparent py-1 text-fg outline-none placeholder:text-fg-tertiary",
            phone ? "text-[16px] leading-5" : "text-base",
          )}
        />
        {text.trim() === "" && !focused && !phone ? (
          <KeyBadge className="mb-1.5 me-1.5">R</KeyBadge>
        ) : (
          <IconButton
            icon={ArrowUp}
            label="Send"
            size={28}
            variant="primary"
            disabled={text.trim() === ""}
            onClick={send}
            onMouseDown={(e) => e.preventDefault()}
          />
        )}
      </div>
    </div>
  )
}
