import { describe, expect, test } from "bun:test"
import type { MenuItemConstructorOptions } from "electron"
import { type ContextMenuActions, type ContextMenuSpot, contextMenuTemplate } from "../src/contextMenu.ts"

const plain: ContextMenuSpot = {
  x: 10,
  y: 20,
  mediaType: "none",
  hasImageContents: false,
  srcURL: "",
  linkURL: "",
  selectionText: "",
  isEditable: false,
  editFlags: {
    canUndo: false,
    canRedo: false,
    canCut: false,
    canCopy: false,
    canPaste: false,
    canDelete: false,
    canSelectAll: true,
    canEditRichly: false,
  },
  misspelledWord: "",
  dictionarySuggestions: [],
}

const recorder = () => {
  const calls: Array<[string, ...unknown[]]> = []
  const actions: ContextMenuActions = {
    copyImageAt: (x, y) => calls.push(["copyImageAt", x, y]),
    saveImage: (url) => calls.push(["saveImage", url]),
    copyText: (text) => calls.push(["copyText", text]),
    openExternal: (url) => calls.push(["openExternal", url]),
    replaceMisspelling: (word) => calls.push(["replaceMisspelling", word]),
    addToDictionary: (word) => calls.push(["addToDictionary", word]),
  }
  return { calls, actions }
}

const labels = (template: MenuItemConstructorOptions[]) => template.map((item) => item.label ?? item.role ?? item.type)

const click = (template: MenuItemConstructorOptions[], label: string) => {
  const onClick = template.find((item) => item.label === label)?.click
  if (onClick === undefined) throw new Error(`no "${label}" in the menu`)
  ;(onClick as () => void)()
}

describe("right-click menu", () => {
  test("an image: copy it, save it, copy its address", () => {
    const { calls, actions } = recorder()
    const template = contextMenuTemplate(
      { ...plain, mediaType: "image", hasImageContents: true, srcURL: "https://box/files/a.png" },
      actions,
    )
    expect(labels(template)).toEqual(["Copy Image", "Save Image As…", "Copy Image Address"])
    click(template, "Copy Image")
    click(template, "Save Image As…")
    click(template, "Copy Image Address")
    expect(calls).toEqual([
      ["copyImageAt", 10, 20],
      ["saveImage", "https://box/files/a.png"],
      ["copyText", "https://box/files/a.png"],
    ])
  })

  test("an image from a blob has no address to copy", () => {
    const { actions } = recorder()
    const template = contextMenuTemplate(
      { ...plain, mediaType: "image", hasImageContents: true, srcURL: "blob:https://box/1" },
      actions,
    )
    expect(labels(template)).toEqual(["Copy Image", "Save Image As…"])
  })

  test("an image inside a link: the image's items, then the link's", () => {
    const { calls, actions } = recorder()
    const template = contextMenuTemplate(
      {
        ...plain,
        mediaType: "image",
        hasImageContents: true,
        srcURL: "https://box/a.png",
        linkURL: "https://example.com/",
      },
      actions,
    )
    expect(labels(template)).toEqual([
      "Copy Image",
      "Save Image As…",
      "Copy Image Address",
      "separator",
      "Open Link in Browser",
      "Copy Link",
    ])
    click(template, "Open Link in Browser")
    expect(calls).toEqual([["openExternal", "https://example.com/"]])
  })

  test("selected text: copy", () => {
    const { actions } = recorder()
    expect(labels(contextMenuTemplate({ ...plain, selectionText: "hello" }, actions))).toEqual(["copy"])
  })

  test("a text field with a misspelling: suggestions, then editing", () => {
    const { calls, actions } = recorder()
    const template = contextMenuTemplate(
      {
        ...plain,
        isEditable: true,
        misspelledWord: "helo",
        dictionarySuggestions: ["hello", "help"],
        editFlags: { ...plain.editFlags, canPaste: true },
      },
      actions,
    )
    expect(labels(template)).toEqual([
      "hello",
      "help",
      "Add to Dictionary",
      "separator",
      "cut",
      "copy",
      "paste",
      "selectAll",
    ])
    expect(template.find((item) => item.role === "paste")?.enabled).toBe(true)
    expect(template.find((item) => item.role === "cut")?.enabled).toBe(false)
    click(template, "hello")
    click(template, "Add to Dictionary")
    expect(calls).toEqual([
      ["replaceMisspelling", "hello"],
      ["addToDictionary", "helo"],
    ])
  })

  test("nothing under the pointer: no menu", () => {
    const { actions } = recorder()
    expect(contextMenuTemplate(plain, actions)).toEqual([])
  })
})
