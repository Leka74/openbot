// How a card's answer reaches the brain. In a chat it goes at once; "Needs you" holds it a few
// seconds first, so the owner can take it back (Z) before the Bot ever sees it.
import { createContext, useContext } from "react"

/** Runs `send` now, a little later, or never: an answer taken back resolves to `undefined`. */
export type AnswerGate = <A>(send: () => Promise<A>) => Promise<A | undefined>

export const AnswerGateContext = createContext<AnswerGate>((send) => send())

export const useAnswerGate = (): AnswerGate => useContext(AnswerGateContext)
