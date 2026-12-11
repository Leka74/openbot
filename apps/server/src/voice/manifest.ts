/**
 * What voice calls download (experiment), pinned by size and SHA-256 like voice input's Parakeet:
 * Kokoro's voices. Speech in and the sherpa-onnx library come from voice input, which a call needs
 * anyway; the thinking and talking is the Bot's own.
 */
import { type PinnedFiles, pinnedBytes, type SttPlatform } from "../stt/manifest.ts"
import kokoroFiles from "./kokoro-files.json"

export interface VoiceManifest {
  readonly voices: {
    readonly label: string
    readonly files: PinnedFiles
    /** Installs marked with this tarball's SHA-256 hold the same files, byte for byte. */
    readonly previousArchiveSha256: string
    /** Files in the downloaded folder. */
    readonly model: string
    readonly voices: string
    readonly tokens: string
    readonly dataDir: string
    readonly lexicon: string
    readonly lang: string
  }
}

export const VOICE_MANIFEST: VoiceManifest = {
  voices: {
    label: "Kokoro",
    files: kokoroFiles,
    previousArchiveSha256: "c5f7e2d2caf082bc1d20fb70334a61d99d20b484500aad32e7cf84c128ea3298",
    model: "model.onnx",
    voices: "voices.bin",
    tokens: "tokens.txt",
    dataDir: "espeak-ng-data",
    lexicon: "lexicon-us-en.txt",
    lang: "en-us",
  },
}

/** Voice calls run where voice input runs (Kokoro uses the same sherpa-onnx library). */
export const voiceDownloadBytes = (manifest: VoiceManifest, platform: SttPlatform | undefined): number | undefined =>
  platform === undefined ? undefined : pinnedBytes(manifest.voices.files)
