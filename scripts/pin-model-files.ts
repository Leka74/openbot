/**
 * `bun scripts/pin-model-files.ts <hf-repo> <commit> <out.json>`: pins every file of a Hugging Face model
 * repo at one commit by size and SHA-256, for the brain's voice manifests. Large files carry their
 * SHA-256 in the tree listing (LFS); small ones are downloaded and hashed.
 *
 *   bun scripts/pin-model-files.ts csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8 2bda32ec70b097a55adaa07d9a7173915b43cc78 apps/server/src/stt/parakeet-files.json
 *   bun scripts/pin-model-files.ts csukuangfj/kokoro-multi-lang-v1_0 f7b96bb6bef5c5da4d3aa4f4e0498fbbf62dc78b apps/server/src/voice/kokoro-files.json
 */
import { createHash } from "node:crypto"

interface TreeEntry {
  readonly type: "file" | "directory"
  readonly path: string
  readonly size: number
  readonly lfs?: { readonly oid: string }
}

const [repo, commit, out] = process.argv.slice(2)
if (repo === undefined || commit === undefined || out === undefined)
  throw new Error("usage: bun scripts/pin-model-files.ts <hf-repo> <commit> <out.json>")

const fetchOk = async (url: string) => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return response
}

const entries: Array<TreeEntry> = []
let page: string | undefined = `https://huggingface.co/api/models/${repo}/tree/${commit}?recursive=true`
while (page !== undefined) {
  const response = await fetchOk(page)
  entries.push(...((await response.json()) as Array<TreeEntry>))
  page = response.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1]
}

const url = `https://huggingface.co/${repo}/resolve/${commit}`
const files = []
for (const entry of entries) {
  if (entry.type !== "file" || entry.path === ".gitattributes") continue
  const sha256 =
    entry.lfs?.oid ??
    createHash("sha256")
      .update(new Uint8Array(await (await fetchOk(`${url}/${entry.path}`)).arrayBuffer()))
      .digest("hex")
  files.push({ path: entry.path, bytes: entry.size, sha256 })
}

await Bun.write(out, `${JSON.stringify({ url, files }, null, 2)}\n`)
console.log(`${out}: ${files.length} files, ${files.reduce((sum, file) => sum + file.bytes, 0)} bytes`)
