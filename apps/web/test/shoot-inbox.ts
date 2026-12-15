/**
 * Inbox screenshots against the dev mock server, desktop (1440×900 @2x) and iPhone (393×852 @3x): the
 * list, a decision, an approval and a form open as documents, a Slack draft, moving on after an answer
 * (with Undo), Done, the In progress and Closed tabs, and "Nothing needs you".
 * Along the way it checks that Z takes an answer back, and that held answers and Done really reach
 * the brain.
 *
 *   bun apps/web/test/shoot-inbox.ts [--dark|--light]   → apps/web/test/screenshots/inbox-*.png
 *
 * Env: OPENBOT_CHROMIUM (default /usr/bin/chromium).
 */
import { join } from "node:path"
import { chromium, type Page } from "playwright-core"
import { chromiumPath, screenshotDir, startMock } from "./shoot.ts"
import { IPHONE, openDevice } from "./shoot-mobile.ts"

const theme = process.argv.includes("--dark") ? "dark" : "light"
const save = (page: Page, name: string) => page.screenshot({ path: join(screenshotDir, `inbox-${name}-${theme}.png`) })
const settle = async (page: Page) => {
  await page.mouse.move(0, 899)
  await page.waitForTimeout(450)
}

/** Answers whatever is open, the way the owner would from the keyboard, until nothing is left. */
const answerAll = async (page: Page) => {
  for (let i = 0; i < 20; i++) {
    const card = page.locator("[data-inbox-card] [data-card]").first()
    if (!(await card.isVisible().catch(() => false))) return
    const kind = await card.getAttribute("data-card")
    if (kind === "question") await page.keyboard.press("a")
    else if (kind === "form") {
      await card.locator("input").first().fill("Lekë Dobruna")
      await page.keyboard.press("Control+Enter")
    } else if (kind === "secret") {
      await card.locator("input").fill("BA 4471 2290")
      await page.keyboard.press("Enter")
    } else if (kind === "handoff" || kind === "slack-draft") await page.keyboard.press("2")
    else await page.keyboard.press("1")
    await page.waitForTimeout(350)
  }
}

const mock = await startMock(["--fast"])
const browser = await chromium.launch({ executablePath: chromiumPath })
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: theme,
  })
  await context.addInitScript((t) => localStorage.setItem("openbot.theme", t), theme)
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${mock.url}/#/inbox`)
  await page.getByTestId("inbox-list-rows").waitFor()
  await settle(page)
  await save(page, "desktop-list")
  await page.locator("[data-tab=progress]").click()
  await settle(page)
  await save(page, "desktop-progress")
  await page.locator("[data-tab=needs]").click()
  await page.locator("[data-inbox-item]", { hasText: "Roll 2.0.22" }).click()
  await page.getByTestId("inbox-item").waitFor()
  await settle(page)
  await save(page, "desktop-item")
  await page.keyboard.press("1")
  await page.getByTestId("inbox-flash").waitFor()
  await settle(page)
  await save(page, "desktop-answered")
  await page.keyboard.press("z")
  await page.getByTestId("inbox-breadcrumb").filter({ hasText: "Roll 2.0.22" }).waitFor()
  await page.keyboard.press("Escape")
  await page.locator("[data-inbox-item]", { hasText: "Reply to Dana" }).click()
  await settle(page)
  await save(page, "desktop-slack")
  await page.keyboard.press("Escape")
  await page.locator("[data-inbox-item]", { hasText: "run a command" }).click()
  await page.getByTestId("inbox-item").waitFor()
  await settle(page)
  await save(page, "desktop-approval")
  await page.keyboard.press("Escape")
  await page.locator("[data-inbox-item]", { hasText: "Traveler details" }).click()
  await page.getByTestId("inbox-item").waitFor()
  await settle(page)
  await save(page, "desktop-form")
  // Done on the form: after its hold it is off the list for good, also after a reload.
  await page.keyboard.press("e")
  await page.getByTestId("inbox-flash").filter({ hasText: "Marked done" }).waitFor()
  await settle(page)
  await save(page, "desktop-done")
  await page.getByTestId("inbox-flash").waitFor({ state: "detached", timeout: 8_000 })
  await page.reload()
  await page.getByTestId("inbox-list-rows").waitFor()
  if ((await page.locator("[data-inbox-item]", { hasText: "Traveler details" }).count()) > 0)
    throw new Error("Done didn't reach the brain: the form is back after a reload")
  await page.locator("[data-inbox-item]").first().click()
  await answerAll(page)
  await page.getByTestId("inbox-empty").waitFor()
  // The last answer goes once its Undo window closes.
  await page.getByTestId("inbox-flash").waitFor({ state: "detached", timeout: 8_000 })
  await page.locator("[data-tab=closed]").click()
  await settle(page)
  await save(page, "desktop-closed")
  // After a reload the brain has every answer.
  await page.waitForTimeout(500)
  await page.reload()
  await page.getByTestId("inbox-empty").waitFor()
  await settle(page)
  await save(page, "desktop-empty")

  const phone = await openDevice(browser, mock.url, IPHONE, theme)
  await phone.page.getByTestId("inbox-entry").tap()
  await phone.page.getByTestId("inbox-empty").waitFor()
  await settle(phone.page)
  await save(phone.page, "phone-empty")
  await mock.stop()
} finally {
  await browser.close()
}

// A fresh mock for the phone's full list (the one above was answered empty).
const fresh = await startMock(["--fast"])
const browser2 = await chromium.launch({ executablePath: chromiumPath })
try {
  const phone = await openDevice(browser2, fresh.url, IPHONE, theme)
  phone.page.setDefaultTimeout(15_000)
  await phone.page.getByTestId("inbox-entry").waitFor()
  await settle(phone.page)
  await save(phone.page, "phone-home")
  await phone.page.getByTestId("inbox-entry").tap()
  await phone.page.getByTestId("inbox-list-rows").waitFor()
  await settle(phone.page)
  await save(phone.page, "phone-list")
  await phone.page.locator("[data-inbox-item]", { hasText: "Roll 2.0.22" }).tap()
  await phone.page.getByTestId("inbox-item").waitFor()
  await settle(phone.page)
  await save(phone.page, "phone-item")
  await phone.page.getByRole("button", { name: "Back" }).first().tap()
  await phone.page.locator("[data-inbox-item]", { hasText: "run a command" }).tap()
  await phone.page.getByTestId("inbox-item").waitFor()
  await settle(phone.page)
  await save(phone.page, "phone-approval")
  await phone.page.getByRole("button", { name: "Back" }).first().tap()
  await phone.page.locator("[data-inbox-item]", { hasText: "Reply to Dana" }).tap()
  await settle(phone.page)
  await save(phone.page, "phone-slack")
  await phone.page.getByRole("button", { name: "Send message" }).tap()
  await phone.page.getByTestId("inbox-flash").waitFor()
  await settle(phone.page)
  await save(phone.page, "phone-answered")
  await phone.page.getByRole("button", { name: "Undo" }).tap()
  await phone.page.getByRole("button", { name: "Send message" }).waitFor()
  if (phone.errors.length > 0) console.log(phone.errors.join("\n"))
} finally {
  await browser2.close()
  await fresh.stop()
}
