/**
 * The twenty existing films are the regression suite.
 *
 * Phase 1 of the expansion roadmap adds a timeline evaluator and new drawing
 * paths. The risk is not that the new code fails - a failing test says so.
 * The risk is that the new code quietly changes what the OLD films draw, and
 * nothing notices because nobody renders twenty films by hand after a commit.
 *
 * So this records every drawing call the renderer makes for every film, at
 * several timestamps each, and hashes the trace. A change to any existing
 * film's output changes a hash and fails here with the film named.
 *
 * WHY A TRACE AND NOT A FRAME HASH. `renderFrame` needs `window.document`,
 * so a real frame needs a browser. The three passes that draw the content -
 * annotations, flow and labels - take an injected projection and a 2D
 * context, which a recording object can stand in for. That is the same
 * approach `check-placed-labels.mts` already takes, and it is better than a
 * pixel hash for this purpose: when something changes, the trace says which
 * call changed rather than only that some pixel did.
 *
 * The films live in the map-interface repo, which owns them. This reads them
 * where they are rather than keeping a second copy to drift.
 *
 *   node --experimental-strip-types scripts/check-film-regression.mts
 *   node --experimental-strip-types scripts/check-film-regression.mts --update
 */
import { createRequire } from "node:module"
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs"
import { createHash } from "node:crypto"
import { join } from "node:path"

const require_ = createRequire(import.meta.url)
/**
 * Which build to record.
 *
 * Defaults to this repo's own `dist`. Point MOTION_DIST at the compiled
 * output of an older commit and the same harness records what the renderer
 * drew THEN - which is how "these changes moved no film" gets proven against
 * the previous renderer rather than against a file written after the fact.
 */
const DIST = process.env.MOTION_DIST ?? "../dist"
const from = (file: string) => require_(`${DIST}/${file}`)

const { drawAnnotations, drawAnnotationLabels } = from("draw-annotations.js")
const { drawFlow } = from("draw-flow.js")
const { withSpaces } = from("space.js")
const { flowScenesFor, toScreen } = from("raster.js")
const { totalDuration, sceneWindows, sceneAt, cameraFor } = from("timeline.js")
const { themeOf } = from("theme.js")
const yaml = require_("js-yaml")

/**
 * Two sources, both snapshotted by the same mechanism.
 *
 * The twenty real films belong to the map-interface repo, which owns them, so
 * they are read where they are rather than copied here to drift. This repo's
 * own `examples/` holds the FEATURE FIXTURES - one document per capability,
 * shipped in the same commit as the capability - and those are covered too,
 * because a fixture that quietly stops exercising its feature is as bad as a
 * film that quietly changes.
 */
const FILMS =
  process.env.MOTION_FILMS ??
  "C:/Users/cplha/map-interface/public/motion-examples"

const FIXTURES = join(import.meta.dirname, "..", "examples")

const SNAPSHOT = join(import.meta.dirname, "film-snapshot.json")
const UPDATE = process.argv.includes("--update")

const FRAME = { width: 1920, height: 1080 }
/** Quoted against 1080, the same way the renderer quotes it. */
const SCALE = 1.5
const ZOOM = 14

let failures = 0
const fail = (why: string) => {
  failures++
  console.log(`  FAIL  ${why}`)
}
const ok = (what: string) => console.log(`  ok    ${what}`)

/* ── a context that writes down everything ────────────────────────────── */

/** Rounded, so float noise does not read as a change. */
const n = (v: unknown) => {
  const x = Number(v)
  return Number.isFinite(x) ? Math.round(x * 1000) / 1000 : String(v)
}

interface Recorder {
  context: CanvasRenderingContext2D
  trace: string[]
}

function recordingContext(): Recorder {
  const trace: string[] = []

  const state = {
    font: "600 15px sans-serif",
    textAlign: "center",
    textBaseline: "middle",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "",
    lineJoin: "",
    strokeStyle: "",
    fillStyle: "",
    shadowColor: "",
    shadowBlur: 0,
  }
  const stack: Array<typeof state> = []
  const self = () => context as unknown as typeof state

  /** Realistic enough to exercise wrapping and collision, exact enough to diff. */
  const widthOf = (text: string, font: string) => {
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 15)
    return text.length * size * 0.54
  }

  const context = {
    ...state,
    save() {
      stack.push({ ...self() })
    },
    restore() {
      const prior = stack.pop()
      if (prior) Object.assign(context, prior)
    },
    measureText(text: string) {
      return { width: widthOf(text, self().font) }
    },
    beginPath() {
      trace.push("begin")
    },
    moveTo(x: number, y: number) {
      trace.push(`move ${n(x)} ${n(y)}`)
    },
    lineTo(x: number, y: number) {
      trace.push(`line ${n(x)} ${n(y)}`)
    },
    closePath() {
      trace.push("close")
    },
    arc(x: number, y: number, r: number, a: number, b: number) {
      trace.push(`arc ${n(x)} ${n(y)} ${n(r)} ${n(a)} ${n(b)}`)
    },
    rect(x: number, y: number, w: number, h: number) {
      trace.push(`rect ${n(x)} ${n(y)} ${n(w)} ${n(h)}`)
    },
    fillRect(x: number, y: number, w: number, h: number) {
      const s = self()
      trace.push(`fillRect ${n(x)} ${n(y)} ${n(w)} ${n(h)} ${s.fillStyle} a=${n(s.globalAlpha)}`)
    },
    fill() {
      const s = self()
      trace.push(`fill ${s.fillStyle} a=${n(s.globalAlpha)}`)
    },
    stroke() {
      const s = self()
      trace.push(
        `stroke ${s.strokeStyle} w=${n(s.lineWidth)} a=${n(s.globalAlpha)}` +
          (s.shadowBlur ? ` glow=${s.shadowColor}/${n(s.shadowBlur)}` : "")
      )
    },
    fillText(text: string, x: number, y: number) {
      const s = self()
      trace.push(
        `text ${JSON.stringify(text)} ${n(x)} ${n(y)} ${s.textAlign} ${s.font} ${s.fillStyle} a=${n(s.globalAlpha)}`
      )
    },
    strokeText(text: string, x: number, y: number) {
      const s = self()
      trace.push(
        `halo ${JSON.stringify(text)} ${n(x)} ${n(y)} ${s.strokeStyle} w=${n(s.lineWidth)}`
      )
    },
    translate(x: number, y: number) {
      trace.push(`translate ${n(x)} ${n(y)}`)
    },
    rotate(a: number) {
      trace.push(`rotate ${n(a)}`)
    },
    scale(x: number, y: number) {
      trace.push(`scale ${n(x)} ${n(y)}`)
    },
    setLineDash(d: number[]) {
      trace.push(`dash ${JSON.stringify(d)}`)
    },
    clip() {
      trace.push("clip")
    },
    ellipse(x: number, y: number, rx: number, ry: number) {
      trace.push(`ellipse ${n(x)} ${n(y)} ${n(rx)} ${n(ry)}`)
    },
    drawImage() {
      trace.push("image")
    },
    createLinearGradient() {
      return { addColorStop() {} }
    },
  }

  return { context: context as unknown as CanvasRenderingContext2D, trace }
}

/* ── one film, at several moments ─────────────────────────────────────── */

/**
 * Samples per SCENE, not per film.
 *
 * Nine samples spread over a whole film sounded fine and was not: the feature
 * fixture grew from six scenes to nine, its duration went 41s to 62s, and the
 * recorded call count went DOWN - because the samples landed in different
 * scenes and simply missed some. A regression suite that does not visit every
 * scene cannot speak for the scenes it skipped.
 *
 * Three per scene: one while elements are arriving, one in the middle, one
 * near the end, so an entrance, a tween mid-flight and a settled frame are
 * all covered.
 */
const PER_SCENE = 3

/**
 * The projection for a geographic film, at one instant.
 *
 * Canvas annotations never reach this - `isCanvas` routes them to the canvas
 * projector inside each pass - but a film addressed in degrees draws NOTHING
 * without it. One film in the corpus is exactly that (`openverb-the-standard`,
 * the same deck placed off Africa to prove the equator trick), and with a null
 * projection it recorded nine lines of nothing while appearing to pass. A
 * tripwire that silently covers no film is the failure this whole audit is
 * about, so the camera is supplied.
 */
function projectorAt(doc: unknown, now: number) {
  const windows = sceneWindows(doc)
  const at = sceneAt(windows, now)
  if (!at) return null
  const camera = cameraFor(doc, at.scene)
  if (!camera) return null
  return (lng: number, lat: number) =>
    toScreen(lng, lat, camera, FRAME.width, FRAME.height)
}

/** Lines that are a drawing call rather than a sample marker. */
const isDraw = (line: string) => !line.startsWith("@ ")

function traceOf(doc: unknown): { trace: string[]; calls: number; frames: string[] } {
  const annotations = withSpaces(doc)
  const scenes = flowScenesFor(doc)
  const theme = themeOf(doc)
  const all: string[] = []
  const frames: string[] = []

  /**
   * Every scene, sampled inside itself.
   *
   * Never on a boundary, where a window is ambiguous and a sample would flap
   * between runs - so each sample sits a fraction into the scene rather than
   * at its edges.
   */
  const moments: number[] = []
  for (const window_ of sceneWindows(doc)) {
    const span = window_.end - window_.start
    for (let i = 0; i < PER_SCENE; i++) {
      moments.push(window_.start + (span * (i + 0.5)) / PER_SCENE)
    }
  }
  // A document with no scenes still gets looked at rather than passing empty.
  if (!moments.length) moments.push(totalDuration(doc) / 2)

  for (const now of moments) {
    const { context, trace } = recordingContext()
    const project = projectorAt(doc, now)

    drawAnnotations(context, annotations, scenes, now, project, SCALE, ZOOM, FRAME, theme)
    drawFlow(context, annotations, scenes, now, project, SCALE, FRAME)
    drawAnnotationLabels(context, annotations, scenes, now, project, SCALE, ZOOM, FRAME, theme)

    all.push(`@ ${Math.round(now * 1000) / 1000}`, ...trace)
    frames.push(trace.join("\n"))
  }

  return { trace: all, calls: all.filter(isDraw).length, frames }
}

const hash = (lines: string[]) =>
  createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 16)

/* ── run ──────────────────────────────────────────────────────────────── */

console.log("\nthe existing films, call for call\n")

if (!existsSync(FILMS)) {
  console.log(`  note  the twenty films are not at ${FILMS}.`)
  console.log("        Set MOTION_FILMS to snapshot them; fixtures still run.\n")
}

/** Every document to snapshot, with the directory it came from. */
const sources: Array<{ dir: string; file: string }> = []
for (const dir of [FIXTURES, FILMS]) {
  if (!existsSync(dir)) continue
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".ov"))
    .sort()) {
    sources.push({ dir, file })
  }
}

if (!sources.length) {
  fail(`no .ov documents in ${FIXTURES} or ${FILMS}, so this proves nothing`)
}

/**
 * Two documents cannot share a `name`.
 *
 * Results are keyed by the document's own name, and the directories are
 * walked in order, so a second document with the same name silently
 * overwrites the first. That is not theoretical: a film was briefly kept in
 * both directories, the stale copy was scanned last and won, and a real
 * change to the live one recorded as no change at all. A tripwire that can
 * be stepped over without a sound is worse than none, so this refuses to
 * run instead.
 */
const byName = new Map<string, string>()
for (const { dir, file } of sources) {
  const named = (yaml.load(readFileSync(join(dir, file), "utf8")) as { name?: string })?.name
  if (!named) continue
  const seen = byName.get(named)
  if (seen) {
    fail(
      `two documents are both named "${named}" - ${seen} and ${join(dir, file)}. ` +
        `One would silently overwrite the other's result. Rename one, or keep only one.`
    )
  }
  byName.set(named, join(dir, file))
}

const prior: Record<string, { hash: string; calls: number }> = existsSync(SNAPSHOT)
  ? JSON.parse(readFileSync(SNAPSHOT, "utf8"))
  : {}
const current: Record<string, { hash: string; calls: number }> = {}

for (const { dir, file } of sources) {
  const name = file.replace(/\.ov$/, "")
  let doc: unknown
  try {
    doc = yaml.load(readFileSync(join(dir, file), "utf8"))
  } catch (error) {
    fail(`${name} would not parse: ${(error as Error).message}`)
    continue
  }

  let got: { trace: string[]; calls: number }
  try {
    got = traceOf(doc)
  } catch (error) {
    fail(`${name} threw while drawing: ${(error as Error).message}`)
    continue
  }

  // A film that draws nothing would pass a hash comparison for ever while
  // rendering a blank frame, so the count is asserted as well as the hash.
  if (got.calls === 0) {
    fail(`${name} made no drawing calls at any of its ${got.frames.length} samples`)
    continue
  }

  /**
   * A feature fixture has to MOVE.
   *
   * Its whole job is to exercise an animation, so if every sample draws the
   * same thing it is a still frame with a hash - it would keep passing while
   * the feature it was written to protect rotted away. The real films are not
   * held to this: a documentary scene that holds steady is a legitimate scene.
   */
  if (dir === FIXTURES && new Set(got.frames).size < 2) {
    fail(
      `${name} is a fixture and draws the same thing at all ${got.frames.length} samples, so it exercises no animation`
    )
    continue
  }

  const entry = { hash: hash(got.trace), calls: got.calls }
  current[name] = entry

  const was = prior[name]
  if (!was) {
    console.log(`  new   ${name.padEnd(42)} ${entry.calls} calls  ${entry.hash}`)
  } else if (was.hash !== entry.hash) {
    fail(
      `${name} draws differently: ${was.calls} calls / ${was.hash} -> ${entry.calls} calls / ${entry.hash}`
    )
  } else {
    ok(`${name.padEnd(42)} ${entry.calls} calls  ${entry.hash}`)
  }
}

for (const name of Object.keys(prior)) {
  if (!(name in current)) fail(`${name} was in the snapshot and is no longer there`)
}

if (UPDATE) {
  writeFileSync(SNAPSHOT, `${JSON.stringify(current, null, 2)}\n`)
  console.log(`\n  wrote ${Object.keys(current).length} films to film-snapshot.json`)
  console.log("  Review the diff before committing: this is the tripwire.\n")
  process.exit(0)
}

console.log(
  failures
    ? `\n${failures} failure(s). If a change is intended, rerun with --update and review the diff.\n`
    : `\nAll ${sources.length} documents draw exactly as recorded.\n`
)
process.exit(failures ? 1 : 0)
