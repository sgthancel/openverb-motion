/**
 * `draw`: does a line actually stroke itself on?
 *
 * This file exists because of `kind: "image"`. That kind is declared in the
 * format, listed in this renderer's own valid-kinds list under a comment
 * saying the renderer draws it, and nothing draws it. It validates, it lints
 * clean, and it renders nothing - for as long as nobody executed the path.
 *
 * So `draw` is not checked by reading the code that implements it. It is
 * checked by recording every call the renderer makes and MEASURING the path
 * it laid down: at a third of the way through a stroke-on, is the polyline
 * on the canvas a third as long as the finished one?
 *
 *   node --experimental-strip-types scripts/check-draw.mts
 */
import { createRequire } from "node:module"

const require_ = createRequire(import.meta.url)
const { drawAnnotations, drawAnnotationLabels } = require_("../dist/draw-annotations.js")

let failures = 0
let blind = 0
let probes = 0

const fail = (why: string) => {
  failures++
  console.log(`  FAIL  ${why}`)
}
const ok = (what: string) => console.log(`  ok    ${what}`)

function check(what: string, holds: () => boolean, brokenHolds: () => boolean) {
  probes++
  if (!holds()) return fail(what)
  if (brokenHolds()) {
    blind++
    console.log(`  BLIND ${what} - passes even when broken`)
    return
  }
  ok(what)
}

/* ── a canvas that remembers the path ─────────────────────────────────── */

interface Recorded {
  /** Each completed path, as the points it was built from. */
  paths: Array<{ points: Array<[number, number]>; closed: boolean }>
  strokes: number
  fills: Array<{ style: string; alpha: number }>
  texts: string[]
}

function recorder() {
  const out: Recorded = { paths: [], strokes: 0, fills: [], texts: [] }
  let current: Array<[number, number]> = []
  let closed = false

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

  const settle = () => {
    if (current.length) out.paths.push({ points: [...current], closed })
    current = []
    closed = false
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
    measureText: (t: string) => ({ width: t.length * 8 }),
    beginPath() {
      settle()
    },
    moveTo(x: number, y: number) {
      current = [[x, y]]
      closed = false
    },
    lineTo(x: number, y: number) {
      current.push([x, y])
    },
    closePath() {
      closed = true
    },
    stroke() {
      out.strokes++
      // The path stays current: the renderer strokes the same path twice,
      // casing then colour, so settling here would double-count it.
    },
    fill() {
      const s = self()
      out.fills.push({ style: String(s.fillStyle), alpha: s.globalAlpha })
    },
    fillText(t: string) {
      out.texts.push(t)
    },
    strokeText() {},
    arc() {},
    ellipse() {},
    rect() {},
    fillRect() {},
    drawImage() {},
    translate() {},
    rotate() {},
    scale() {},
    setLineDash() {},
    clip() {},
    createLinearGradient: () => ({ addColorStop() {} }),
  }

  return {
    context: context as unknown as CanvasRenderingContext2D,
    out,
    finish: settle,
  }
}

const FRAME = { width: 1920, height: 1080 }
const SCALE = 1.5

/** A straight horizontal line in canvas space, so its length is arithmetic. */
const LINE = {
  id: "l",
  kind: "line",
  space: "canvas",
  label: "WHAT CAN BE DONE TO YOU",
  geometry: { type: "LineString", coordinates: [[10, 50], [90, 50]] },
  style: { color: "#D9674A", weight: 2.5 },
  smooth: false,
}

const SCENES: unknown = [{ id: "s1", start: 0, end: 20, annotationIds: ["l", "p"] }]

function draw(annotation: unknown, now: number) {
  const r = recorder()
  drawAnnotations(r.context, [annotation] as never, SCENES as never, now, null, SCALE, 14, FRAME)
  r.finish()
  return r.out
}

function labels(annotation: unknown, now: number) {
  const r = recorder()
  drawAnnotationLabels(r.context, [annotation] as never, SCENES as never, now, null, SCALE, 14, FRAME)
  r.finish()
  return r.out
}

/** Length of the longest recorded path. */
const lengthOf = (out: Recorded) => {
  let best = 0
  for (const path of out.paths) {
    let total = 0
    for (let i = 1; i < path.points.length; i++) {
      total += Math.hypot(
        path.points[i][0] - path.points[i - 1][0],
        path.points[i][1] - path.points[i - 1][1]
      )
    }
    best = Math.max(best, total)
  }
  return best
}

console.log("\nstroke-on, measured off the canvas\n")

/* ── the control: a line with no `draw` is exactly as it was ──────────── */

const plain = draw(LINE, 10)
const full = lengthOf(plain)

check(
  `a plain line draws its whole length (${full.toFixed(1)}px) and strokes twice`,
  () => full > 0 && plain.strokes === 2,
  () => full > 1e9
)

/* ── a stroke-on in progress ──────────────────────────────────────────── */

const drawing = { ...LINE, draw: { at: 2, duration: 6, easing: "linear" } }

check(
  "nothing is drawn before the stroke-on is due",
  () => {
    const out = draw(drawing, 1.9)
    return lengthOf(out) === 0 && out.strokes === 0
  },
  () => {
    const out = draw(drawing, 5)
    return lengthOf(out) === 0 && out.strokes === 0
  }
)

for (const [t, want] of [
  [3.5, 0.25],
  [5.0, 0.5],
  [6.5, 0.75],
] as const) {
  const got = lengthOf(draw(drawing, t)) / full
  check(
    `at ${t}s the line is ${(want * 100).toFixed(0)}% drawn (measured ${(got * 100).toFixed(1)}%)`,
    () => Math.abs(got - want) < 0.005,
    // The same comparison against the finished length must not pass.
    () => Math.abs(1 - want) < 0.005
  )
}

check(
  "a finished stroke-on is indistinguishable from a plain line",
  () => {
    const done = draw(drawing, 8)
    return (
      Math.abs(lengthOf(done) - full) < 1e-9 && done.strokes === plain.strokes
    )
  },
  () => {
    const mid = draw(drawing, 5)
    return Math.abs(lengthOf(mid) - full) < 1e-9
  }
)

check(
  "it stays finished for the rest of the window",
  () => Math.abs(lengthOf(draw(drawing, 19.5)) - full) < 1e-9,
  () => Math.abs(lengthOf(draw(drawing, 19.5))) === 0
)

/* ── the label must not precede the line ──────────────────────────────── */

check(
  "the label is withheld until the line begins drawing",
  () => labels(drawing, 1.9).texts.length === 0,
  () => labels(drawing, 5).texts.length === 0
)

check(
  "the label appears once the line is under way",
  () => labels(drawing, 5).texts.length === 1,
  () => labels(drawing, 1.9).texts.length === 1
)

check(
  "a line with no `draw` keeps its label from the start",
  () => labels(LINE, 0.05).texts.length === 1,
  () => labels(LINE, 0.05).texts.length === 0
)

/* ── polygons ─────────────────────────────────────────────────────────── */

const BOX = {
  id: "p",
  kind: "polygon",
  space: "canvas",
  geometry: {
    type: "Polygon",
    coordinates: [[[20, 20], [80, 20], [80, 70], [20, 70], [20, 20]]],
  },
  style: { color: "#1D4ED8", fill_color: "#1D4ED8", fill_opacity: 0.2, weight: 2 },
  smooth: false,
}
const boxDrawing = { ...BOX, draw: { at: 0, duration: 4, easing: "linear" } }

check(
  "a finished polygon closes its outline",
  () => draw(BOX, 10).paths.some((p) => p.closed),
  () => draw(BOX, 10).paths.every((p) => p.closed === false)
)

check(
  "a polygon part-way through does NOT close",
  () => draw(boxDrawing, 2).paths.every((p) => !p.closed),
  () => draw(boxDrawing, 10).paths.every((p) => !p.closed)
)

check(
  "a polygon's fill fades in with the outline rather than popping",
  () => {
    const quarter = draw(boxDrawing, 1).fills[0]
    const whole = draw(BOX, 10).fills[0]
    // 0.2 fill_opacity x 0.25 drawn, against 0.2 at full.
    return (
      quarter !== undefined &&
      whole !== undefined &&
      Math.abs(quarter.alpha - whole.alpha * 0.25) < 1e-6
    )
  },
  () => {
    const quarter = draw(boxDrawing, 1).fills[0]
    const whole = draw(BOX, 10).fills[0]
    return Math.abs(quarter.alpha - whole.alpha) < 1e-6
  }
)

check(
  "a finished polygon fills at its declared opacity, unchanged",
  () => {
    const done = draw(boxDrawing, 4).fills[0]
    const whole = draw(BOX, 10).fills[0]
    return Math.abs(done.alpha - whole.alpha) < 1e-9
  },
  () => {
    const part = draw(boxDrawing, 1).fills[0]
    const whole = draw(BOX, 10).fills[0]
    return Math.abs(part.alpha - whole.alpha) < 1e-9
  }
)

/* ── shorthands ───────────────────────────────────────────────────────── */

check(
  "`draw: <seconds>` works as a shorthand",
  () => {
    const short = { ...LINE, draw: 4 }
    const got = lengthOf(draw(short, 2)) / full
    // Default easing is ease-in-out, so half the TIME is half the LENGTH.
    return Math.abs(got - 0.5) < 0.005
  },
  () => {
    const short = { ...LINE, draw: 4 }
    return Math.abs(lengthOf(draw(short, 2)) / full - 1) < 0.005
  }
)

console.log(`\n${probes} assertions, ${failures} failed, ${blind} blind\n`)
process.exit(failures || blind ? 1 : 0)
