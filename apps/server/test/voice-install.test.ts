import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type PinnedFiles, pinnedBytes } from "../src/stt/manifest.ts"
import { downloadVoice, isVoiceInstalled, voiceLayout } from "../src/voice/engine.ts"
import { VOICE_MANIFEST, type VoiceManifest } from "../src/voice/manifest.ts"
import { pinFolder, repinned } from "./helpers.ts"

const OLD_TARBALL_SHA256 = "1".repeat(64)

let root: string
let server: Bun.Server<undefined>
let kokoro: PinnedFiles

const manifestWith = (files: PinnedFiles): VoiceManifest => ({
  voices: { ...VOICE_MANIFEST.voices, files, previousArchiveSha256: OLD_TARBALL_SHA256 },
})

const freshLayout = () => voiceLayout(join(mkdtempSync(join(tmpdir(), "openbot-voice-test-")), "voice"))

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "openbot-voice-fixtures-"))
  mkdirSync(join(root, "kokoro", "espeak-ng-data", "voices"), { recursive: true })
  writeFileSync(join(root, "kokoro", "model.onnx"), "model")
  writeFileSync(join(root, "kokoro", "voices.bin"), "voices")
  writeFileSync(join(root, "kokoro", "espeak-ng-data", "voices", "en"), "espeak")
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => {
      const file = new URL(request.url).pathname.slice(1)
      if (file === "kokoro/never-ends") return new Response(new ReadableStream({ pull: () => new Promise(() => {}) }))
      return new Response(Bun.file(join(root, file)))
    },
  })
  kokoro = pinFolder(root, `http://127.0.0.1:${server.port}`, "kokoro")
})
afterAll(() => {
  void server.stop(true)
  rmSync(root, { recursive: true, force: true })
})

describe("installing voice calls", () => {
  test("downloads every pinned file into its folder and marks the install", async () => {
    const layout = freshLayout()
    const progress: Array<number> = []
    await downloadVoice(
      layout,
      manifestWith(kokoro),
      (downloaded) => progress.push(downloaded),
      AbortSignal.timeout(10_000),
    )
    expect(readFileSync(join(layout.voices, "espeak-ng-data", "voices", "en"), "utf8")).toBe("espeak")
    expect(readFileSync(join(layout.voices, "model.onnx"), "utf8")).toBe("model")
    expect(progress.at(-1)).toBe(pinnedBytes(kokoro))
    expect(await isVoiceInstalled(layout, manifestWith(kokoro))).toBe(true)
  })

  test("a file that is not as pinned fails the install and leaves nothing behind", async () => {
    const failsWith = async (files: PinnedFiles, problem: string) => {
      const layout = freshLayout()
      await expect(downloadVoice(layout, manifestWith(files), () => {}, AbortSignal.timeout(10_000))).rejects.toThrow(
        problem,
      )
      expect(existsSync(layout.root)).toBe(false)
    }
    await failsWith(
      repinned(kokoro, "voices.bin", { sha256: "0".repeat(64) }),
      "voices.bin does not match its pinned checksum",
    )
    await failsWith(repinned(kokoro, "model.onnx", { bytes: 2 }), "model.onnx is larger than its pinned 2 bytes")
  })

  test("a failed file stops the downloads still running", async () => {
    const layout = freshLayout()
    const stuck = { path: "never-ends", bytes: 1_000, sha256: "0".repeat(64) }
    const files = repinned({ ...kokoro, files: [stuck, ...kokoro.files] }, "voices.bin", { sha256: "0".repeat(64) })
    await expect(downloadVoice(layout, manifestWith(files), () => {}, AbortSignal.timeout(60_000))).rejects.toThrow(
      "voices.bin does not match its pinned checksum",
    )
    expect(existsSync(layout.root)).toBe(false)
  })

  test("an install from the old Kokoro tarball still counts", async () => {
    const markedWith = (marker: string) => {
      const layout = freshLayout()
      mkdirSync(layout.root)
      writeFileSync(layout.marker, marker)
      return isVoiceInstalled(layout, manifestWith(kokoro))
    }
    expect(await markedWith(OLD_TARBALL_SHA256)).toBe(true)
    expect(await markedWith("2".repeat(64))).toBe(false)
  })
})
