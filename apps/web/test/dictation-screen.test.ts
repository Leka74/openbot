import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import type { SttStatus } from "@openbot/contracts"
import { chromium, type Browser, type Page } from "playwright-core"
import { chromiumPath, openPage, type RunningMock, startMock } from "./shoot.ts"

const FAKE_MICROPHONE = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]
const EXPENSE_BOX = 'textarea[aria-label="Message Expense Clerk"]'
const LIVE = "Check the staging deploy"
const FINAL = "Check the staging deploy and tell me if it is green."

const draftIs = (page: Page, expected: string) =>
  page.waitForFunction(
    ({ selector, value }) => document.querySelector<HTMLTextAreaElement>(selector)?.value === value,
    { selector: EXPENSE_BOX, value: expected },
  )

const mockStt = async (mock: RunningMock): Promise<{ readonly status: SttStatus; readonly discards: number }> =>
  (await fetch(`${mock.url}/api/mock/stt`)).json() as Promise<{ readonly status: SttStatus; readonly discards: number }>

const setMockStt = async (
  mock: RunningMock,
  state: { readonly failsAppend: boolean; readonly resetToReady?: boolean; readonly finishDelayMs?: number },
) => {
  const query = `failsAppend=${state.failsAppend ? 1 : 0}&resetToReady=${state.resetToReady ? 1 : 0}&finishDelayMs=${state.finishDelayMs ?? 0}`
  await fetch(`${mock.url}/api/mock/stt?${query}`, { method: "POST" })
}

const trackMicrophoneTracks = (page: Page) =>
  page.evaluate(() => {
    const tracks: Array<MediaStreamTrack> = []
    const requestMicrophone = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await requestMicrophone(constraints)
      tracks.push(...stream.getTracks())
      return stream
    }
    Object.assign(window, { dictationTracks: tracks })
  })

const microphoneReleased = (page: Page) =>
  page.waitForFunction(() => {
    const tracks = (window as unknown as { readonly dictationTracks: ReadonlyArray<MediaStreamTrack> }).dictationTracks
    return tracks.length > 0 && tracks.every((track) => track.readyState === "ended")
  })

const openExpenseChat = async (browser: Browser, url: string) => {
  const opened = await openPage(browser, url, "dark", "#/c/cnv_expense")
  await opened.page.context().grantPermissions(["microphone"])
  await trackMicrophoneTracks(opened.page)
  return { ...opened, box: opened.page.getByRole("textbox", { name: "Message Expense Clerk" }) }
}

describe.skipIf(!existsSync(chromiumPath))("dictation against the dev mock", () => {
  let mock: RunningMock
  let browser: Browser
  beforeAll(async () => {
    mock = await startMock(["--fast"])
    browser = await chromium.launch({ executablePath: chromiumPath, args: FAKE_MICROPHONE })
  }, 30_000)
  afterAll(async () => {
    await browser?.close()
    await mock?.stop()
  })
  beforeEach(() => setMockStt(mock, { failsAppend: false, resetToReady: true }))

  test("shows the transcript while you speak, finalizes it on stop and leaves the caret after it", async () => {
    const { page, errors, box } = await openExpenseChat(browser, mock.url)
    await box.fill("Hey,")
    await page.getByRole("button", { name: "Dictate" }).click()
    await page.getByTestId("dictation-recording").waitFor()
    await draftIs(page, `Hey, ${LIVE}`)
    await page.waitForTimeout(1200)
    await expect(page.getByTestId("dictation-recording").innerText()).resolves.toContain("0:01")
    await page.getByRole("button", { name: "Stop dictation" }).click()
    await draftIs(page, `Hey, ${FINAL}`)
    await page.getByRole("button", { name: "Dictate" }).waitFor()
    await page.waitForFunction((selector) => {
      const textarea = document.querySelector<HTMLTextAreaElement>(selector)
      return (
        textarea !== null && document.activeElement === textarea && textarea.selectionStart === textarea.value.length
      )
    }, EXPENSE_BOX)
    expect(errors).toEqual([])
  }, 30_000)

  test("Escape cancels a recording and restores the draft", async () => {
    const { page, errors, box } = await openExpenseChat(browser, mock.url)
    await box.fill("keep me")
    await page.getByRole("button", { name: "Dictate" }).click()
    await draftIs(page, `keep me ${LIVE}`)
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: "Dictate" }).waitFor()
    expect(await box.inputValue()).toBe("keep me")
    await microphoneReleased(page)
    expect(errors).toEqual([])
  }, 30_000)

  test("Enter while dictating stops the microphone and sends the whole message once", async () => {
    const { page, errors, box } = await openExpenseChat(browser, mock.url)
    await box.fill("Draft")
    await page.getByRole("button", { name: "Dictate" }).click()
    await draftIs(page, `Draft ${LIVE}`)
    await box.press("Enter")
    await box.press("Enter")
    const sent = page.getByTestId("transcript").getByText(`Draft ${FINAL}`, { exact: true })
    await sent.waitFor()
    await draftIs(page, "")
    await microphoneReleased(page)
    await page.waitForTimeout(300)
    expect(await sent.count()).toBe(1)
    expect(errors).toEqual([])
  }, 30_000)

  test("the Send button while dictating stops the microphone and sends the whole message", async () => {
    const { page, errors, box } = await openExpenseChat(browser, mock.url)
    await box.fill("Button")
    await page.getByRole("button", { name: "Dictate" }).click()
    await draftIs(page, `Button ${LIVE}`)
    await page.getByRole("button", { name: "Send" }).click()
    await page.getByTestId("transcript").getByText(`Button ${FINAL}`, { exact: true }).waitFor()
    await draftIs(page, "")
    await microphoneReleased(page)
    expect(errors).toEqual([])
  }, 30_000)

  test("leaving the conversation while a sent dictation finishes still sends it there", async () => {
    const { page, errors, box } = await openExpenseChat(browser, mock.url)
    await box.fill("Leaving")
    await page.getByRole("button", { name: "Dictate" }).click()
    await draftIs(page, `Leaving ${LIVE}`)
    await setMockStt(mock, { failsAppend: false, finishDelayMs: 1_500 })
    await box.press("Enter")
    await page.evaluate(() => {
      location.hash = "#/c/cnv_travel"
    })
    await page.waitForTimeout(2_500)
    await microphoneReleased(page)
    await page.evaluate(() => {
      location.hash = "#/c/cnv_expense"
    })
    const sent = page.getByTestId("transcript").getByText(`Leaving ${FINAL}`, { exact: true })
    await sent.waitFor()
    expect(await sent.count()).toBe(1)
    await draftIs(page, "")
    expect(errors).toEqual([])
  }, 30_000)

  test("coming back before a sent dictation finishes shows it finishing, then an empty box", async () => {
    const { page, errors, box } = await openExpenseChat(browser, mock.url)
    await box.fill("Midway")
    await page.getByRole("button", { name: "Dictate" }).click()
    await draftIs(page, `Midway ${LIVE}`)
    await setMockStt(mock, { failsAppend: false, finishDelayMs: 2_000 })
    await box.press("Enter")
    await page.evaluate(() => {
      location.hash = "#/c/cnv_travel"
    })
    await page.waitForTimeout(300)
    await page.evaluate(() => {
      location.hash = "#/c/cnv_expense"
    })
    await page.getByRole("status", { name: "Finishing the transcript" }).waitFor()
    expect(await box.getAttribute("readonly")).not.toBeNull()
    const sent = page.getByTestId("transcript").getByText(`Midway ${FINAL}`, { exact: true })
    await sent.waitFor()
    await draftIs(page, "")
    await page.getByRole("button", { name: "Dictate" }).waitFor()
    expect(await sent.count()).toBe(1)
    expect(errors).toEqual([])
  }, 30_000)

  test("coming back before a stopped dictation finishes shows the final transcript once it lands", async () => {
    const { page, errors, box } = await openExpenseChat(browser, mock.url)
    await box.fill("Halfway")
    await page.getByRole("button", { name: "Dictate" }).click()
    await draftIs(page, `Halfway ${LIVE}`)
    await setMockStt(mock, { failsAppend: false, finishDelayMs: 2_000 })
    await page.getByRole("button", { name: "Stop dictation" }).click()
    await page.evaluate(() => {
      location.hash = "#/c/cnv_travel"
    })
    await page.waitForTimeout(300)
    await page.evaluate(() => {
      location.hash = "#/c/cnv_expense"
    })
    await draftIs(page, `Halfway ${FINAL}`)
    expect(await box.getAttribute("readonly")).toBeNull()
    expect(errors).toEqual([])
  }, 30_000)

  test("leaving New chat while a sent dictation finishes sends it without pulling you back", async () => {
    const { page, errors } = await openPage(browser, mock.url, "dark", "#/c/cnv_travel")
    await page.context().grantPermissions(["microphone"])
    await trackMicrophoneTracks(page)
    await page.getByRole("button", { name: "New chat", exact: true }).click()
    await page.getByRole("combobox", { name: "To" }).fill("Expense")
    const box = page.getByRole("textbox", { name: "Message Bot" })
    await box.fill("From new chat")
    await page.getByRole("button", { name: "Dictate" }).click()
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message Bot"]')?.value.includes("staging") ===
        true,
    )
    await setMockStt(mock, { failsAppend: false, finishDelayMs: 1_500 })
    await box.press("Enter")
    await page.evaluate(() => {
      location.hash = "#/c/cnv_travel"
    })
    await page.waitForTimeout(2_500)
    expect(await page.evaluate(() => location.hash)).toBe("#/c/cnv_travel")
    await page.evaluate(() => {
      location.hash = "#/c/cnv_expense"
    })
    await page.getByTestId("transcript").getByText(`From new chat ${FINAL}`, { exact: true }).waitFor()
    expect(errors).toEqual([])
  }, 30_000)

  test("New chat with nobody picked keeps the dictated message instead of dropping it", async () => {
    const { page, errors } = await openPage(browser, mock.url, "dark", "#/c/cnv_travel")
    await page.context().grantPermissions(["microphone"])
    await page.getByRole("button", { name: "New chat", exact: true }).click()
    const box = page.getByRole("textbox", { name: "Message Bot" })
    await box.fill("Kept")
    await page.getByRole("button", { name: "Dictate" }).click()
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message Bot"]')?.value.includes("staging") ===
        true,
    )
    await box.press("Enter")
    await page.getByText("Pick who to message first").waitFor()
    await page.waitForFunction(
      (expected) =>
        document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message Bot"]')?.value === expected,
      `Kept ${FINAL}`,
    )
    expect(errors).toEqual([])
  }, 30_000)

  test("New chat: a Bot picked while the transcript finishes gets the message", async () => {
    const { page, errors } = await openPage(browser, mock.url, "dark", "#/c/cnv_travel")
    await page.context().grantPermissions(["microphone"])
    await page.getByRole("button", { name: "New chat", exact: true }).click()
    const box = page.getByRole("textbox", { name: "Message Bot" })
    await box.fill("Picked late")
    await page.getByRole("button", { name: "Dictate" }).click()
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message Bot"]')?.value.includes("staging") ===
        true,
    )
    await setMockStt(mock, { failsAppend: false, finishDelayMs: 1_500 })
    await box.press("Enter")
    await page.getByRole("combobox", { name: "To" }).fill("Expense")
    await page.getByTestId("transcript").getByText(`Picked late ${FINAL}`, { exact: true }).waitFor()
    expect(await page.evaluate(() => location.hash)).toBe("#/c/cnv_expense")
    expect(errors).toEqual([])
  }, 30_000)

  test("an attachment removed while the transcript finishes is not sent with the message", async () => {
    const { page, errors, box } = await openExpenseChat(browser, mock.url)
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("notes") })
    const remove = page.getByRole("button", { name: "Remove notes.txt" })
    await remove.waitFor()
    await page.waitForFunction(
      () =>
        document.querySelector('[aria-label="Remove notes.txt"]')?.parentElement?.querySelector('[role="status"]') ==
        null,
    )
    await box.fill("Note")
    await setMockStt(mock, { failsAppend: false, finishDelayMs: 1_500 })
    await page.getByRole("button", { name: "Dictate" }).click()
    await draftIs(page, `Note ${LIVE}`)
    await box.press("Enter")
    await remove.click()
    const transcript = page.getByTestId("transcript")
    await transcript.getByText(`Note ${FINAL}`, { exact: true }).waitFor()
    await page.waitForTimeout(300)
    expect(await transcript.getByRole("link", { name: "notes.txt" }).count()).toBe(0)
    expect(errors).toEqual([])
  }, 30_000)

  test("a transcription failure stops the microphone, keeps what was heard, says so, discards the dictation and allows another", async () => {
    const { page, box } = await openExpenseChat(browser, mock.url)
    await box.fill("Before")
    const discardsBefore = (await mockStt(mock)).discards
    await page.getByRole("button", { name: "Dictate" }).click()
    await draftIs(page, `Before ${LIVE}`)
    await setMockStt(mock, { failsAppend: true })
    await page.getByText("Voice input could not transcribe", { exact: false }).waitFor()
    await page.getByRole("button", { name: "Dictate" }).waitFor()
    await microphoneReleased(page)
    expect(await box.inputValue()).toBe(`Before ${LIVE}`)
    expect((await mockStt(mock)).discards).toBe(discardsBefore + 1)
    await setMockStt(mock, { failsAppend: false })
    await page.getByRole("button", { name: "Dictate" }).click()
    await draftIs(page, `Before ${LIVE} ${LIVE}`)
    await page.getByRole("button", { name: "Stop dictation" }).click()
    await draftIs(page, `Before ${LIVE} ${FINAL}`)
  }, 30_000)

  test("switching conversation mid-dictation stops it and leaves both drafts as they were", async () => {
    const { page, errors, box } = await openExpenseChat(browser, mock.url)
    await box.fill("expense draft")
    await page.getByRole("button", { name: "Dictate" }).click()
    await draftIs(page, `expense draft ${LIVE}`)
    await page.evaluate(() => {
      location.hash = "#/c/cnv_travel"
    })
    await microphoneReleased(page)
    expect(await page.locator("textarea").first().inputValue()).toBe("")
    await page.evaluate(() => {
      location.hash = "#/c/cnv_expense"
    })
    await draftIs(page, "expense draft")
    await page.getByRole("button", { name: "Dictate" }).waitFor()
    expect(errors).toEqual([])
  }, 30_000)

  test("Dictate appears when installation finishes after leaving Settings", async () => {
    const { page, errors } = await openExpenseChat(browser, mock.url)
    try {
      await page.getByRole("button", { name: "Account" }).click()
      await page.getByRole("menuitem", { name: "Computers" }).click()
      await page.getByTestId("settings-nav-general").click()
      const voice = page.getByTestId("settings-voice")
      await voice.getByRole("button", { name: "Turn off" }).click()
      await voice.getByRole("button", { name: "Turn on" }).click()
      await voice.getByText("Downloading Parakeet", { exact: false }).waitFor()
      await page.getByRole("button", { name: "Close settings" }).click()
      await voice.waitFor({ state: "detached" })
      expect((await mockStt(mock)).status.state).toBe("installing")
      expect(await page.getByRole("button", { name: "Dictate", exact: true }).count()).toBe(0)

      await setMockStt(mock, { failsAppend: false, resetToReady: true })
      await page.getByRole("button", { name: "Dictate", exact: true }).waitFor({ timeout: 5000 })
      expect(await page.getByRole("dialog", { name: "Settings", exact: true }).count()).toBe(0)
      expect(errors).toEqual([])
    } finally {
      await page.context().close()
    }
  }, 30_000)

  test("Settings turns voice input off and on, showing the download as it progresses", async () => {
    const { page, errors } = await openPage(browser, mock.url, "dark", "#/c/cnv_expense")
    await page.getByRole("button", { name: "Account" }).click()
    await page.getByRole("menuitem", { name: "Computers" }).click()
    await page.getByTestId("settings-nav-general").click()
    const voice = page.getByTestId("settings-voice")
    await voice.getByRole("button", { name: "Turn off" }).click()
    await voice.getByText("downloads about 500 MB once", { exact: false }).waitFor()
    await voice.getByRole("button", { name: "Turn on" }).click()
    await voice.getByText("Downloading Parakeet", { exact: false }).waitFor()
    await voice.getByRole("button", { name: "Turn off" }).waitFor({ timeout: 10_000 })
    expect((await mockStt(mock)).status.state).toBe("ready")
    expect(errors).toEqual([])
  }, 30_000)
})
