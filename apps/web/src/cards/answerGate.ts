// How a card's answer reaches the brain. In a chat it goes at once; the Inbox holds it a few
// seconds first, so the owner can take it back (Z) before the Bot ever sees it.
import { createContext, useContext } from "react"

/** Runs `send` now, a little later, or never: an answer taken back resolves to `undefined`. */
export type AnswerGate = <A>(send: () => Promise<A>) => Promise<A | undefined>

export const AnswerGateContext = createContext<AnswerGate>((send) => send())

export const useAnswerGate = (): AnswerGate => useContext(AnswerGateContext)

export interface HeldAnswer<A> {
  /** What the send returned, or `undefined` once taken back. */
  readonly result: Promise<A | undefined>
  /** Takes the answer back while it is held; false once it has gone. */
  readonly undo: () => boolean
}

export interface AnswerHold {
  /** Holds `send` for the delay; one already held goes first. `onSent` sees what the send returned. */
  readonly hold: <A>(send: () => Promise<A>, onSent?: (result: A) => void) => HeldAnswer<A>
  /** Sends the held answer now (leaving the view, closing the page). */
  readonly flush: () => void
}

export const makeAnswerHold = (delayMs: number): AnswerHold => {
  let held: (() => void) | undefined
  const flush = () => held?.()
  return {
    flush,
    hold: <A>(send: () => Promise<A>, onSent?: (result: A) => void): HeldAnswer<A> => {
      flush()
      let resolve: (value: A | undefined) => void = () => undefined
      const result = new Promise<A | undefined>((settle) => {
        resolve = settle
      })
      const sendNow = () => {
        clearTimeout(timer)
        held = undefined
        void send().then((value) => {
          onSent?.(value)
          resolve(value)
        })
      }
      const timer = setTimeout(sendNow, delayMs)
      held = sendNow
      return {
        result,
        undo: () => {
          if (held !== sendNow) return false
          clearTimeout(timer)
          held = undefined
          resolve(undefined)
          return true
        },
      }
    },
  }
}
