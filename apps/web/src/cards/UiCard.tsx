import type { CardState, EntryId, UiCard as UiCardModel, UiValues } from "@openbot/contracts"
import { Card, CardActions, CardHeader, Icon, OptionRow, PillButton, Sheet, Spinner, StatusPill, cn } from "@openbot/ui"
import { Check, ChevronDown } from "lucide-react"
import { useId, useState, type ReactNode } from "react"
import { UiBlockView } from "./UiBlocks.tsx"
import { useCommand } from "../details/kit.tsx"
import { useAnswerGate } from "./answerGate.ts"
import type { CardViewProps } from "./Cards.tsx"
import { modKey } from "../palette/SearchPalette.tsx"

export function UiCard({
  card,
  state,
  entryId,
  layout,
  className,
}: CardViewProps & { readonly card: UiCardModel }): ReactNode {
  const act = useCommand("cards.act", entryId ?? "")
  const gate = useAnswerGate()
  return (
    <UiCardContent
      card={card}
      state={state}
      entryId={entryId}
      pending={act.pending}
      error={act.error}
      layout={layout}
      className={className}
      onAct={(actionId, values) => {
        if (entryId !== undefined) void gate(() => act.run({ entryId, actionId, values }))
      }}
    />
  )
}

export function UiCardContent({
  card,
  state,
  entryId,
  pending,
  error,
  onAct,
  layout = "card",
  className,
}: {
  readonly card: UiCardModel
  readonly state: CardState
  readonly entryId?: EntryId | undefined
  readonly pending: boolean
  readonly error?: string | undefined
  readonly onAct: (actionId: string, values: UiValues) => void
  /** `document`: "Needs you" shows the title itself; the card sits flat and its actions are a numbered list. */
  readonly layout?: "card" | "document" | undefined
  readonly className?: string | undefined
}): ReactNode {
  const id = useId()
  const [expanded, setExpanded] = useState(!card.collapsed)
  const [actionId, setActionId] = useState<string>()
  const [form, setForm] = useState(() => ({
    blocks: card.blocks,
    edited: new Map<string, string | ReadonlyArray<string>>(),
  }))
  let edited = form.edited
  if (form.blocks !== card.blocks) {
    edited = new Map()
    for (const block of card.blocks) {
      if (block.type !== "input" && block.type !== "choice") continue
      const value = form.edited.get(block.id)
      if (block.type === "input" && typeof value === "string") edited.set(block.id, value)
      if (block.type === "choice" && value !== undefined && typeof value !== "string") {
        const selected = value.filter((optionId) => block.options.some((option) => option.id === optionId))
        edited.set(block.id, block.mode === "one" ? selected.slice(0, 1) : selected)
      }
    }
    setForm({ blocks: card.blocks, edited })
  }
  const answered = state.status === "resolved"
  const inputs: Record<string, string | ReadonlyArray<string>> = Object.create(null)
  for (const block of card.blocks) {
    if (block.type === "choice") inputs[block.id] = edited.get(block.id) ?? block.default ?? []
    if (block.type === "input") inputs[block.id] = edited.get(block.id) ?? block.default ?? ""
  }
  const values = answered ? (state.answer?.values ?? {}) : inputs
  if (card.version !== 1)
    return (
      <Card className={cn("max-w-[min(100%,560px)]!", className)} data-card="ui" data-status={state.status}>
        <p className="text-base break-words">{card.fallback}</p>
      </Card>
    )
  const disabled = pending || state.status !== "pending" || entryId === undefined
  const blocks = card.blocks.map((block, index) => (
    <UiBlockView
      key={index}
      block={block}
      values={values}
      onChange={(key, value) => setForm((current) => ({ ...current, edited: new Map(current.edited).set(key, value) }))}
      disabled={disabled}
      answered={answered}
      namePrefix={id}
    />
  ))
  const failure = error && !answered && (
    <p role="alert" className="text-sm text-danger-fg">
      {error}
    </p>
  )
  if (layout === "document")
    return (
      <div
        className={cn("flex min-w-0 flex-col gap-4 break-words", className)}
        data-card="ui"
        data-status={state.status}
        aria-label={card.title ?? "Bot reply"}
      >
        {card.subtitle && <p className="text-lg text-fg-secondary">{card.subtitle}</p>}
        {blocks}
        {failure}
        {card.actions && card.actions.length > 0 && (
          <div data-card-actions>
            <Sheet className="border-line-secondary">
              {card.actions.map((action, index) => (
                <OptionRow
                  key={action.id}
                  optionKey={String(index + 1)}
                  data-variant={action.style ?? "secondary"}
                  data-label={action.label}
                  disabled={disabled}
                  selected={answered && state.answer?.actionId === action.id}
                  className={cn("group min-h-11", action.style === "danger" && "text-danger-fg")}
                  onClick={() => {
                    setActionId(action.id)
                    onAct(action.id, values)
                  }}
                  trailing={
                    <ChoiceTrailing
                      loading={pending && actionId === action.id}
                      chosen={answered && state.answer?.actionId === action.id}
                      primary={action.style === "primary"}
                    />
                  }
                >
                  <span className="flex flex-wrap items-baseline gap-x-3">
                    <span className="break-words">{action.label}</span>
                    {action.style === "primary" && (
                      <span className="shrink-0 text-sm text-fg-tertiary">recommended</span>
                    )}
                  </span>
                </OptionRow>
              ))}
            </Sheet>
          </div>
        )}
      </div>
    )
  return (
    <Card
      className={cn("min-w-0 max-w-[min(100%,560px)]! break-words", className)}
      data-card="ui"
      data-status={state.status}
      aria-label={card.title ?? "Bot reply"}
    >
      {card.collapsed ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={`${id}-blocks`}
          onClick={() => setExpanded((value) => !value)}
          className="flex min-h-11 items-center gap-2 text-start text-base"
        >
          <span className="min-w-0 flex-1">{card.fallback}</span>
          {answered && <StatusPill tone="success">Answered</StatusPill>}
          <Icon icon={ChevronDown} size="md" className={cn("shrink-0 text-icon-tertiary", expanded && "rotate-180")} />
        </button>
      ) : (
        (card.title || card.subtitle || answered) && (
          <CardHeader
            title={card.title ?? ""}
            subtitle={card.subtitle}
            status={answered ? <StatusPill tone="success">Answered</StatusPill> : undefined}
          />
        )
      )}
      {expanded && (
        <div id={`${id}-blocks`} className="flex min-w-0 flex-col gap-2.5">
          {card.collapsed && (card.title || card.subtitle) && (
            <CardHeader title={card.title ?? ""} subtitle={card.subtitle} />
          )}
          {blocks}
          {answered && (
            <p className="text-sm text-fg-secondary">
              Sent: {card.actions?.find((action) => action.id === state.answer?.actionId)?.label}
            </p>
          )}
          {failure}
          {card.actions && card.actions.length > 0 && (
            <CardActions>
              {card.actions.map((action) => (
                <PillButton
                  key={action.id}
                  variant={action.style ?? "secondary"}
                  size="card"
                  className="h-auto! min-h-11 max-w-full py-2 whitespace-normal!"
                  disabled={disabled}
                  loading={pending && actionId === action.id}
                  onClick={() => {
                    setActionId(action.id)
                    onAct(action.id, values)
                  }}
                >
                  <span className="min-w-0 break-words">{action.label}</span>
                </PillButton>
              ))}
            </CardActions>
          )}
        </div>
      )}
    </Card>
  )
}

/** A numbered choice's end: a spinner while it goes, a check once chosen, "⌘↵ send" on the recommended one. */
function ChoiceTrailing({
  loading,
  chosen,
  primary,
}: {
  readonly loading: boolean
  readonly chosen: boolean
  readonly primary: boolean
}): ReactNode {
  if (loading) return <Spinner size={14} />
  if (chosen) return <Icon icon={Check} size="sm" className="text-success-fg" />
  if (!primary) return null
  return (
    <span className="shrink-0 text-sm text-fg-tertiary opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
      {modKey}↵ send
    </span>
  )
}
