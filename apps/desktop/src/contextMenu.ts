/**
 * The right-click menu in the app's windows (Electron shows none by itself). No Electron here, only
 * its types: unit-tested.
 */
import type { ContextMenuParams, MenuItemConstructorOptions } from "electron"

export type ContextMenuSpot = Pick<
  ContextMenuParams,
  | "x"
  | "y"
  | "mediaType"
  | "hasImageContents"
  | "srcURL"
  | "linkURL"
  | "selectionText"
  | "isEditable"
  | "editFlags"
  | "misspelledWord"
  | "dictionarySuggestions"
>

export interface ContextMenuActions {
  readonly copyImageAt: (x: number, y: number) => void
  readonly saveImage: (url: string) => void
  readonly copyText: (text: string) => void
  readonly openExternal: (url: string) => void
  readonly replaceMisspelling: (word: string) => void
  readonly addToDictionary: (word: string) => void
}

const isWebAddress = (url: string) => /^https?:\/\//i.test(url)

const spellingItems = (spot: ContextMenuSpot, actions: ContextMenuActions): MenuItemConstructorOptions[] => {
  if (!spot.isEditable || spot.misspelledWord === "") return []
  const suggestions = spot.dictionarySuggestions.map((word): MenuItemConstructorOptions => ({
    label: word,
    click: () => actions.replaceMisspelling(word),
  }))
  return [
    ...(suggestions.length > 0 ? suggestions : [{ label: "No Guesses Found", enabled: false }]),
    { label: "Add to Dictionary", click: () => actions.addToDictionary(spot.misspelledWord) },
  ]
}

const imageItems = (spot: ContextMenuSpot, actions: ContextMenuActions): MenuItemConstructorOptions[] => {
  if (spot.mediaType !== "image") return []
  return [
    ...(spot.hasImageContents ? [{ label: "Copy Image", click: () => actions.copyImageAt(spot.x, spot.y) }] : []),
    ...(spot.srcURL === ""
      ? []
      : [
          { label: "Save Image As…", click: () => actions.saveImage(spot.srcURL) },
          ...(isWebAddress(spot.srcURL)
            ? [{ label: "Copy Image Address", click: () => actions.copyText(spot.srcURL) }]
            : []),
        ]),
  ]
}

const linkItems = (spot: ContextMenuSpot, actions: ContextMenuActions): MenuItemConstructorOptions[] => {
  if (!isWebAddress(spot.linkURL)) return []
  return [
    { label: "Open Link in Browser", click: () => actions.openExternal(spot.linkURL) },
    { label: "Copy Link", click: () => actions.copyText(spot.linkURL) },
  ]
}

const editItems = (spot: ContextMenuSpot): MenuItemConstructorOptions[] => {
  if (spot.isEditable)
    return [
      { role: "cut", enabled: spot.editFlags.canCut },
      { role: "copy", enabled: spot.editFlags.canCopy },
      { role: "paste", enabled: spot.editFlags.canPaste },
      { role: "selectAll", enabled: spot.editFlags.canSelectAll },
    ]
  return spot.selectionText.trim() === "" ? [] : [{ role: "copy" }]
}

/** The menu for one right-click, in groups split by separators: empty when there is nothing to offer. */
export const contextMenuTemplate = (spot: ContextMenuSpot, actions: ContextMenuActions): MenuItemConstructorOptions[] =>
  [spellingItems(spot, actions), imageItems(spot, actions), linkItems(spot, actions), editItems(spot)]
    .filter((group) => group.length > 0)
    .flatMap((group, index) => (index === 0 ? group : [{ type: "separator" as const }, ...group]))
