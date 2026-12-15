// "Needs you" list screen: the header, the tabs (Needs you · In progress · Closed), the filter chips
// and one dense row per item; with nothing waiting, "Nothing needs you" and a box to ask any Bot.
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { Bot } from "@openbot/contracts"
import {
  formatAgo,
  type HappeningRow,
  type InboxFilter,
  type NeedsYouPriority,
  type NeedsYouRow,
} from "@openbot/app-model"
import { Avatar, Icon, IconButton, KeyBadge, Menu, MenuItem, PillButton, cn } from "@openbot/ui"
import type { ClosedItem } from "../app/uiState.ts"
import { formatElapsed, useNow } from "../details/TasksTab.tsx"
import { modKey } from "../palette/SearchPalette.tsx"

export type InboxTab = "needs" | "progress" | "closed"

export function ListHeader({
  phone,
  onBack,
  onForward,
}: {
  readonly phone: boolean
  readonly onBack: () => void
  readonly onForward: (() => void) | undefined
}): ReactNode {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1",
        phone ? "h-[calc(56px+env(safe-area-inset-top))] px-3 pt-[env(safe-area-inset-top)]" : "h-16 px-6",
      )}
    >
      <IconButton
        icon={ChevronLeft}
        label="Back"
        size={phone ? 44 : 28}
        className={phone ? "-ms-1" : ""}
        onClick={onBack}
      />
      {!phone && <IconButton icon={ChevronRight} label="Forward" size={28} disabled={!onForward} onClick={onForward} />}
      <h1 className={cn("ms-2 font-medium text-fg", phone ? "text-xl" : "text-lg")}>Needs you</h1>
    </div>
  )
}

export function Tabs({
  tab,
  counts,
  filters,
  filter,
  phone,
  onTab,
  onFilter,
}: {
  readonly tab: InboxTab
  readonly counts: Readonly<Record<InboxTab, number>>
  readonly filters: ReadonlyArray<InboxFilter>
  readonly filter: string | undefined
  readonly phone: boolean
  readonly onTab: (tab: InboxTab) => void
  readonly onFilter: (key: string | undefined) => void
}): ReactNode {
  const tabs: ReadonlyArray<{ readonly id: InboxTab; readonly label: string }> = [
    { id: "needs", label: "Needs you" },
    { id: "progress", label: "In progress" },
    { id: "closed", label: "Closed" },
  ]
  const tabList = (
    <div role="tablist" aria-label="Needs you" className="flex shrink-0 items-stretch gap-6">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          onClick={() => onTab(t.id)}
          data-tab={t.id}
          className="relative flex h-11 shrink-0 items-center gap-1.5 text-base whitespace-nowrap text-fg-secondary transition-colors hover:text-fg aria-selected:text-fg aria-selected:after:absolute aria-selected:after:inset-x-0 aria-selected:after:-bottom-px aria-selected:after:h-0.5 aria-selected:after:rounded-full aria-selected:after:bg-fg"
        >
          {t.label}
          {counts[t.id] > 0 && <span className="text-sm text-fg-tertiary tabular-nums">{counts[t.id]}</span>}
        </button>
      ))}
    </div>
  )
  const chips = filters.length > 1 && (
    <div role="group" aria-label="Filter by Bot" className="flex shrink-0 items-center gap-1.5">
      <Chip active={filter === undefined} onClick={() => onFilter(undefined)}>
        All
      </Chip>
      {filters.map((f) => (
        <Chip
          key={f.key}
          active={filter === f.key}
          label={`${f.bot?.name ?? "A Bot"}, ${f.count}`}
          onClick={() => onFilter(filter === f.key ? undefined : f.key)}
        >
          <Avatar shape={f.bot?.avatar.shape} color={f.bot?.avatar.color} size={16} />
          <span className="tabular-nums">{f.count}</span>
        </Chip>
      ))}
    </div>
  )
  if (phone)
    return (
      <div className="flex shrink-0 flex-col gap-2 border-b border-line-tertiary">
        <div className="overflow-x-auto px-5 [scrollbar-width:none]">{tabList}</div>
        {chips && <div className="overflow-x-auto px-5 pb-2.5 [scrollbar-width:none]">{chips}</div>}
      </div>
    )
  return (
    <div className="mx-6 flex shrink-0 items-center gap-4 border-b border-line-tertiary ps-2">
      {tabList}
      <span className="flex-1" />
      {chips}
    </div>
  )
}

function Chip({
  active,
  label,
  onClick,
  children,
}: {
  readonly active: boolean
  readonly label?: string
  readonly onClick: () => void
  readonly children: ReactNode
}): ReactNode {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      title={label}
      onClick={onClick}
      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm text-fg-secondary hairline border-line-secondary transition-colors hover:bg-hover aria-pressed:border-line aria-pressed:bg-elevated aria-pressed:text-fg aria-pressed:shadow-control"
    >
      {children}
    </button>
  )
}

/** The grid of a row: unread dot, avatar, who, what, priority, when. */
const ROW_GRID = "grid grid-cols-[6px_20px_minmax(0,240px)_minmax(0,1fr)_16px_76px] items-center gap-x-3"

function Who({ bot, where }: { readonly bot: Bot | undefined; readonly where: string | undefined }): ReactNode {
  return (
    <span className="truncate">
      <span className="text-fg">{bot?.name ?? "A Bot"}</span>
      {where && <span className="ms-2 text-fg-tertiary">{where}</span>}
    </span>
  )
}

function What({ title, detail }: { readonly title: string; readonly detail: string | undefined }): ReactNode {
  return (
    <span className="truncate">
      <span className="font-medium text-fg">{title}</span>
      {detail && <span className="ms-2 text-fg-tertiary">{detail}</span>}
    </span>
  )
}

const PRIORITY: Record<NeedsYouPriority, { readonly bars: number; readonly label: string }> = {
  high: { bars: 4, label: "High priority: a Bot is paused until you answer" },
  medium: { bars: 3, label: "Medium priority" },
  low: { bars: 2, label: "Low priority" },
}

export function PriorityBars({ priority }: { readonly priority: NeedsYouPriority }): ReactNode {
  const { bars, label } = PRIORITY[priority]
  return (
    <span role="img" aria-label={label} title={label} className="flex h-3 items-end gap-[2px]">
      {[5, 7, 9, 12].map((height, i) => (
        <span
          key={height}
          style={{ height }}
          className={cn(
            "w-[2.5px] rounded-[1px]",
            i >= bars && "bg-line-secondary",
            i < bars && (priority === "high" ? "bg-warn" : "bg-fg-secondary"),
          )}
        />
      ))}
    </span>
  )
}

function Row({
  phone,
  current,
  dot,
  bot,
  where,
  title,
  detail,
  trailing,
  time,
  onOpen,
  ...data
}: {
  readonly phone: boolean
  readonly current: boolean
  readonly dot: boolean
  readonly bot: Bot | undefined
  readonly where: string | undefined
  readonly title: string
  readonly detail: string | undefined
  readonly trailing: ReactNode
  readonly time: string
  readonly onOpen: () => void
  readonly [data: `data-${string}`]: string
}): ReactNode {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (current) ref.current?.scrollIntoView({ block: "nearest" })
  }, [current])
  const unread = <span className={cn("size-1.5 rounded-full", dot && "bg-warn")} aria-label={dot ? "New" : undefined} />
  if (phone)
    return (
      <button
        ref={ref}
        type="button"
        onClick={onOpen}
        aria-current={current ? "true" : undefined}
        className="grid w-full grid-cols-[6px_32px_minmax(0,1fr)] items-start gap-x-2.5 border-b border-line-quaternary px-4 py-3 text-start active:bg-active"
        {...data}
      >
        <span className="mt-3.5 flex">{unread}</span>
        <Avatar shape={bot?.avatar.shape} color={bot?.avatar.color} size={32} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2 text-sm text-fg-secondary">
            <span className="min-w-0 flex-1">
              <Who bot={bot} where={where} />
            </span>
            {trailing}
            <span className="shrink-0 text-fg-tertiary tabular-nums">{time}</span>
          </span>
          <span className="flex min-w-0 text-[15px] leading-5">
            <What title={title} detail={detail} />
          </span>
        </span>
      </button>
    )
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-current={current ? "true" : undefined}
      className={cn(
        ROW_GRID,
        "h-12 w-full border-b border-line-quaternary px-3 text-start text-base transition-colors duration-100 hover:bg-hover aria-[current=true]:bg-hover",
      )}
      {...data}
    >
      {unread}
      <Avatar shape={bot?.avatar.shape} color={bot?.avatar.color} size={20} />
      <Who bot={bot} where={where} />
      <What title={title} detail={detail} />
      <span className="flex justify-center">{trailing}</span>
      <span className="text-end text-sm text-fg-tertiary tabular-nums">{time}</span>
    </button>
  )
}

export function NeedsYouList({
  rows,
  seen,
  cursor,
  phone,
  now,
  onOpen,
}: {
  readonly rows: ReadonlyArray<NeedsYouRow>
  readonly seen: ReadonlySet<string>
  readonly cursor: string | undefined
  readonly phone: boolean
  readonly now: number
  readonly onOpen: (row: NeedsYouRow) => void
}): ReactNode {
  return (
    <div className="flex flex-col" data-testid="inbox-list-rows">
      {rows.map((row) => (
        <Row
          key={row.id}
          phone={phone}
          current={row.id === cursor}
          dot={!seen.has(row.id)}
          bot={row.bot}
          where={row.where}
          title={row.title}
          detail={row.preview}
          trailing={<PriorityBars priority={row.priority} />}
          time={formatAgo(row.at, now)}
          onOpen={() => onOpen(row)}
          data-inbox-item={row.id}
        />
      ))}
    </div>
  )
}

export function InProgressList({
  rows,
  phone,
  onOpen,
}: {
  readonly rows: ReadonlyArray<HappeningRow>
  readonly phone: boolean
  readonly onOpen: (row: HappeningRow) => void
}): ReactNode {
  const now = useNow(true)
  if (rows.length === 0) return <Quiet>Nothing is running right now.</Quiet>
  return (
    <div className="flex flex-col">
      {rows.map((row) => (
        <Row
          key={row.key}
          phone={phone}
          current={false}
          dot={false}
          bot={row.bot}
          where={undefined}
          title={row.title}
          detail={row.detail}
          trailing={null}
          time={formatElapsed(now - row.since)}
          onOpen={() => onOpen(row)}
          data-happening={row.key}
        />
      ))}
    </div>
  )
}

export function ClosedList({
  items,
  phone,
  now,
  onOpen,
}: {
  readonly items: ReadonlyArray<ClosedItem>
  readonly phone: boolean
  readonly now: number
  readonly onOpen: (item: ClosedItem) => void
}): ReactNode {
  if (items.length === 0) return <Quiet>What you answer here shows up in Closed until you close OpenBot.</Quiet>
  return (
    <div className="flex flex-col">
      {items.map((item) => (
        <Row
          key={item.row.id}
          phone={phone}
          current={false}
          dot={false}
          bot={item.row.bot}
          where={item.row.where}
          title={item.row.title}
          detail={item.outcome}
          trailing={null}
          time={formatAgo(item.at, now)}
          onOpen={() => onOpen(item)}
          data-closed={item.row.id}
        />
      ))}
    </div>
  )
}

function Quiet({ children }: { readonly children: ReactNode }): ReactNode {
  return <p className="px-6 pt-16 text-center text-base text-fg-tertiary">{children}</p>
}

/** Inbox zero: "Nothing needs you", then a box that starts a message to the picked Bot. */
export function NothingNeedsYou({
  bots,
  initialBot,
  phone,
  autoFocus,
  onSend,
}: {
  readonly bots: ReadonlyArray<Bot>
  readonly initialBot: Bot | undefined
  readonly phone: boolean
  readonly autoFocus: boolean
  readonly onSend: (bot: Bot, text: string) => void
}): ReactNode {
  const [text, setText] = useState("")
  const [picked, setPicked] = useState<Bot | undefined>(undefined)
  const [focused, setFocused] = useState(false)
  const bot = picked ?? initialBot
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const box = ref.current
    if (box === null) return
    box.style.height = "auto"
    box.style.height = `${box.scrollHeight}px`
  }, [text])
  useEffect(() => {
    if (autoFocus) ref.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const send = () => {
    if (bot === undefined || text.trim() === "") return
    onSend(bot, text.trim())
    setText("")
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      send()
    }
  }
  return (
    <div className="flex min-h-full flex-col" data-testid="inbox-empty">
      <div
        className={cn("mx-auto flex w-full max-w-[720px] flex-col", phone ? "px-5 pt-10" : "px-10 pt-[max(64px,16vh)]")}
      >
        <h2 className={cn("font-semibold tracking-tight text-fg", phone ? "text-2xl" : "text-[30px] leading-9")}>
          Nothing needs you
        </h2>
        <textarea
          ref={ref}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="What do you need done?"
          aria-label="What do you need done?"
          data-testid="inbox-compose"
          className={cn(
            "mt-7 max-h-[40vh] resize-none border-b border-line-secondary bg-transparent pb-3 text-fg outline-none placeholder:text-fg-tertiary focus:border-line",
            phone ? "text-xl" : "text-2xl",
          )}
        />
        <div className="mt-3 flex items-center gap-2">
          <Menu
            label="Send to"
            trigger={(p) => (
              <button
                {...p}
                type="button"
                aria-label={`Send to ${bot?.name ?? "a Bot"}`}
                data-testid="inbox-compose-bot"
                className="inline-flex h-8 min-w-0 items-center gap-1.5 rounded-full ps-1.5 pe-2.5 text-sm text-fg hairline border-line-secondary transition-colors hover:bg-hover aria-expanded:bg-hover"
              >
                <Avatar shape={bot?.avatar.shape} color={bot?.avatar.color} size={20} />
                <span className="truncate">{bot?.name ?? "Pick a Bot"}</span>
                <Icon icon={ChevronDown} size="sm" className="text-icon-tertiary" />
              </button>
            )}
          >
            {bots.map((b) => (
              <MenuItem
                key={b.id}
                leading={<Avatar shape={b.avatar.shape} color={b.avatar.color} size={20} />}
                checked={b.id === bot?.id}
                onSelect={() => setPicked(b)}
              >
                {b.name}
              </MenuItem>
            ))}
          </Menu>
          <span className="flex-1" />
          <PillButton
            size="sm"
            variant="outline"
            disabled={bot === undefined || text.trim() === ""}
            onClick={send}
            data-testid="inbox-compose-send"
          >
            Send
            {!phone && <KeyBadge className="ms-1.5">{modKey}↵</KeyBadge>}
          </PillButton>
        </div>
      </div>
      {!phone && (
        <p
          className={cn(
            "mt-auto flex items-center justify-center gap-1.5 pt-10 pb-6 text-sm text-fg-tertiary transition-opacity",
            !focused && "opacity-0",
          )}
          aria-hidden={!focused}
        >
          <KeyBadge>esc</KeyBadge>
          Inbox
        </p>
      )}
    </div>
  )
}
