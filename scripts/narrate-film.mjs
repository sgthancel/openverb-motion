/**
 * Speak a document's narration, one track per scene.
 *
 * The format's rule is that narration is TEXT and a recording is an
 * optimisation - `scenes[].content.narration` carries the words, and whoever
 * plays the document speaks them. In the browser that is the speech
 * synthesiser; for an exported file it has to be a real voice, so this uses
 * piper, which runs offline.
 *
 * It also reports whether each scene is long enough to hold its own line.
 * A scene that runs out before its narration does is the most common fault
 * in a narrated film and the easiest to miss while watching silently.
 *
 *   node scripts/narrate-film.mjs <document.ov> <outDir>
 */
import { createRequire } from "node:module"
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const require_ = createRequire(import.meta.url)
const yaml = require_("js-yaml")
const { sceneWindows } = require_("../dist/timeline.js")

const PIPER = process.env.PIPER_EXE ?? "C:/Users/cplha/map-interface/piper/piper.exe"
const VOICE =
  process.env.PIPER_VOICE ?? "C:/Users/cplha/map-interface/piper/models/en_US-amy-medium.onnx"

const [source, outDir] = process.argv.slice(2)
if (!source || !outDir) {
  console.error("usage: narrate-film.mjs <document.ov> <outDir>")
  process.exit(2)
}
if (!existsSync(PIPER)) {
  console.error(`piper not found at ${PIPER} — set PIPER_EXE`)
  process.exit(1)
}

const doc = yaml.load(readFileSync(source, "utf8"))
mkdirSync(outDir, { recursive: true })

const seconds = (wav) => {
  const out = execFileSync("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "csv=p=0",
    wav,
  ])
  return Number(String(out).trim())
}

const plan = []
let tight = 0

for (const window_ of sceneWindows(doc)) {
  const scene = window_.scene
  const text = String(scene.content?.narration ?? "").replace(/\s+/g, " ").trim()
  if (!text) continue

  const wav = join(outDir, `${scene.id}.wav`)
  execFileSync(PIPER, ["--model", VOICE, "--output_file", wav], {
    input: text,
    stdio: ["pipe", "ignore", "ignore"],
  })

  const spoken = seconds(wav)
  const room = window_.end - window_.start
  // A line wants a breath at each end rather than starting on the cut.
  const needs = spoken + 1.4
  const fits = needs <= room
  if (!fits) tight++

  plan.push({ id: scene.id, at: window_.start, spoken, room, wav })
  console.log(
    `  ${fits ? "ok  " : "TIGHT"} ${scene.id.padEnd(16)} ` +
      `spoken ${spoken.toFixed(1)}s in a ${room.toFixed(0)}s scene` +
      (fits ? "" : `  → needs ${needs.toFixed(1)}s`)
  )
}

writeFileSync(join(outDir, "plan.json"), `${JSON.stringify(plan, null, 2)}\n`)
console.log(
  tight
    ? `\n  ${tight} scene(s) too short for their narration. Widen them, or cut the line.\n`
    : `\n  ${plan.length} tracks, every one inside its scene.\n`
)
