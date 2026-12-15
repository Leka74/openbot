// The Inbox's answer hold: an answer waits before it is sent, so Undo can take it back unseen.
import { describe, expect, test } from "bun:test"
import { makeAnswerHold } from "../src/cards/answerGate.ts"

const DELAY = 40

const recorder = () => {
  const sent: string[] = []
  const send = (what: string) => () => {
    sent.push(what)
    return Promise.resolve(`${what} sent`)
  }
  return { sent, send }
}

describe("the answer hold", () => {
  test("sends once the delay is up and resolves with what the send returned", async () => {
    const hold = makeAnswerHold(DELAY)
    const { sent, send } = recorder()
    const seen: string[] = []
    const answer = hold.hold(send("roll out"), (result) => seen.push(result))
    await Bun.sleep(DELAY / 4)
    expect(sent).toEqual([])
    expect(await answer.result).toBe("roll out sent")
    expect(sent).toEqual(["roll out"])
    expect(seen).toEqual(["roll out sent"])
    expect(answer.undo()).toBe(false)
  })

  test("undo within the delay never sends and resolves to undefined", async () => {
    const hold = makeAnswerHold(DELAY)
    const { sent, send } = recorder()
    const answer = hold.hold(send("deny"))
    expect(answer.undo()).toBe(true)
    expect(answer.undo()).toBe(false)
    expect(await answer.result).toBeUndefined()
    await Bun.sleep(DELAY * 2)
    expect(sent).toEqual([])
  })

  test("a second answer sends the held one first, and it can no longer be undone", async () => {
    const hold = makeAnswerHold(DELAY)
    const { sent, send } = recorder()
    const first = hold.hold(send("first"))
    const second = hold.hold(send("second"))
    expect(sent).toEqual(["first"])
    expect(first.undo()).toBe(false)
    expect(await first.result).toBe("first sent")
    expect(second.undo()).toBe(true)
    await Bun.sleep(DELAY * 2)
    expect(sent).toEqual(["first"])
  })

  test("flush (leaving the view, closing the page) sends the held answer at once", async () => {
    const hold = makeAnswerHold(60_000)
    const { sent, send } = recorder()
    const answer = hold.hold(send("discard"))
    hold.flush()
    hold.flush()
    expect(sent).toEqual(["discard"])
    expect(await answer.result).toBe("discard sent")
  })
})
