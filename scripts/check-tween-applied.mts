/**
 * Are tweens actually APPLIED, or merely evaluated?
 *
 * `check-tween.mts` proves the evaluator computes the right numbers. That is
 * not the same as the renderer using them, and the difference is exactly the
 * `kind: "image"` failure: a capability that is declared, validated, linted
 * clean, and never reaches the canvas.
 *
 * So this reads the values back off a recording context. A `color` tween has
 * to change the string handed to `strokeStyle`; a `pos` tween has to move the
 * coordinates handed to `arc`; and the label pass has to agree with the
 * drawing pass about both, or a marker slides out from under its own name.
 *
 * It also pins what is NOT wired yet. `rotate`, `scale` and `value` are in
 * the evaluator's property list and no drawing path reads them. That is
 * recorded here as a fact, so the day one of them is wired this file fails
 * and has to be updated deliberately - rather than the gap sitting unnoticed.
 *
 *   node --experimental-strip-types scripts/check-tween-applied.mts
 */
import { createRequire } from "node:module"

const require_ = createRequire(import.meta.url)
const { drawAnnotations, drawAnnotationLabels } = require_("../dist/draw-annotations.js")
const { TWEENABLE } = require_("../dist/tween.js")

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

/* ── recorder ─────────────────────────────────────────────────────────── */

interface Seen {
  arcs: Array<{ x: number; y: number; r: number; style: string; alpha: number }>
  strokes: Array<{ style: string; width: number; alpha: number }>
  fills: Array<{ style: string; alpha: number }>
  texts: Array<{ text: string; x: number; y: number }>
  path: Array<[number, number]>
}

function recorder() {
  const out: Seen = { arcs: [], strokes: [], fills: [], texts: [], path: [] }
  let pending: { x: number; y: number; r: number } | null = null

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
    beginPath() {},
    moveTo(x: number, y: number) {
      out.path.push([x, y])
    },
    lineTo(x: number, y: number) {
      out.path.push([x, y])
    },
    closePath() {},
    arc(x: number, y: number, r: number) {
      pending = { x, y, r }
    },
    fill() {
      const s = self()
      out.fills.push({ style: String(s.fillStyle), alpha: s.globalAlpha })
      if (pending) {
        out.arcs.push({ ...pending, style: String(s.fillStyle), alpha: s.globalAlpha })
        pending = null
      }
    },
    stroke() {
      const s = self()
      out.strokes.push({
        style: String(s.strokeStyle),
        width: s.lineWidth,
        alpha: s.globalAlpha,
      })
      if (pending) {
        out.arcs.push({ ...pending, style: String(s.strokeStyle), alpha: s.globalAlpha })
        pending = null
      }
    },
    fillText(text: string, x: number, y: number) {
      out.texts.push({ text, x, y })
    },
    strokeText() {},
    ellipse() {},
    rect() {},
    fillRect() {},
    drawImage() {},
    translate() {},
    rotate() {},
    setLineDash() {},
    clip() {},
    createLinearGradient: () => ({ addColorStop() {} }),
  }
  return { context: context as unknown as CanvasRenderingContext2D, out }
}

const FRAME = { width: 1920, height: 1080 }
const SCALE = 1.5
const SCENES: unknown = [{ id: "s", start: 0, end: 20, annotationIds: ["a"] }]

function draw(annotation: unknown, now: number): Seen {
  const r = recorder()
  drawAnnotations(r.context, [annotation] as never, SCENES as never, now, null, SCALE, 14, FRAME)
  return r.out
}
function label(annotation: unknown, now: number): Seen {
  const r = recorder()
  drawAnnotationLabels(r.context, [annotation] as never, SCENES as never, now, null, SCALE, 14, FRAME)
  return r.out
}

/* Window fade is half a second at each end, so sample well inside it. */
const MID = 10

console.log("\ntweens, read back off the canvas\n")

/* ── pos ──────────────────────────────────────────────────────────────── */

const marker = {
  id: "a",
  kind: "marker",
  space: "canvas",
  label: "age 10",
  geometry: { type: "Point", coordinates: [10, 18] },
  style: { color: "#D9A05B" },
}
const travelling = {
  ...marker,
  tween: [{ property: "pos", to: [90, 18], at: 0, duration: 20, easing: "linear" }],
}

const still = draw(marker, MID).arcs[0]
check(
  `a marker with no tween sits where it was written (x=${still.x.toFixed(1)})`,
  () => still !== undefined && still.x > 0,
  () => still.x === 99999
)

check(
  "a `pos` tween moves the marker across the frame",
  () => {
    const early = draw(travelling, 1).arcs[0]
    const late = draw(travelling, 19).arcs[0]
    return late.x - early.x > 1000 && Math.abs(late.y - early.y) < 1e-6
  },
  () => {
    const early = draw(marker, 1).arcs[0]
    const late = draw(marker, 19).arcs[0]
    return late.x - early.x > 1000 && Math.abs(late.y - early.y) < 1e-6
  }
)

check(
  "half way through, the marker is half way along",
  () => {
    const mid = draw(travelling, 10).arcs[0]
    // 10% -> 90% of a 16:9 box 1920 wide; half way is x = 50% = 960.
    return Math.abs(mid.x - 960) < 1
  },
  () => Math.abs(draw(travelling, 1).arcs[0].x - 960) < 1
)

check(
  "the label travels with the marker instead of staying behind",
  () => {
    const early = label(travelling, 1).texts[0]
    const late = label(travelling, 19).texts[0]
    return early !== undefined && late !== undefined && late.x - early.x > 1000
  },
  () => {
    const early = label(marker, 1).texts[0]
    const late = label(marker, 19).texts[0]
    return late.x - early.x > 1000
  }
)

/* ── radius ───────────────────────────────────────────────────────────── */

const circle = {
  id: "a",
  kind: "circle",
  space: "canvas",
  radius: 4,
  geometry: { type: "Point", coordinates: [50, 50] },
  style: { color: "#0F766E", fill_opacity: 0.1 },
}
const growing = {
  ...circle,
  tween: [{ property: "radius", to: 16, at: 0, duration: 10, easing: "linear" }],
}

check(
  "a `radius` tween grows the circle, in the units it declared",
  () => {
    const r0 = draw(circle, MID).arcs[0].r
    const half = draw(growing, 5).arcs[0].r
    const whole = draw(growing, 10).arcs[0].r
    // 4 -> 16 linearly: half way is 10, which is 2.5x the declared 4.
    return (
      Math.abs(half / r0 - 10 / 4) < 1e-6 && Math.abs(whole / r0 - 16 / 4) < 1e-6
    )
  },
  () => {
    const r0 = draw(circle, MID).arcs[0].r
    return Math.abs(draw(circle, 5).arcs[0].r / r0 - 10 / 4) < 1e-6
  }
)

check(
  "a circle growing from nothing does not divide by zero",
  () => {
    const fromZero = {
      ...circle,
      radius: 0,
      tween: [{ property: "radius", to: 20, at: 0, duration: 10, easing: "linear" }],
    }
    const r = draw(fromZero, 10).arcs[0]
    return r !== undefined && Number.isFinite(r.r) && r.r > 1
  },
  () => {
    const r = draw({ ...circle, radius: 0 }, 10).arcs[0]
    return r !== undefined && Number.isFinite(r.r) && r.r > 1
  }
)

/* ── colour and weight ────────────────────────────────────────────────── */

const line = {
  id: "a",
  kind: "line",
  space: "canvas",
  geometry: { type: "LineString", coordinates: [[10, 50], [90, 50]] },
  style: { color: "#000000", weight: 2 },
  smooth: false,
}

check(
  "a `color` tween reaches strokeStyle",
  () => {
    const reddening = {
      ...line,
      tween: [{ property: "color", to: "#ffffff", at: 0, duration: 10, easing: "linear" }],
    }
    // The colour stroke is the second of the two (casing first).
    const mid = draw(reddening, 5).strokes[1].style
    const end = draw(reddening, 10).strokes[1].style
    return mid === "rgb(128, 128, 128)" && end === "rgb(255, 255, 255)"
  },
  () => draw(line, 5).strokes[1].style === "rgb(128, 128, 128)"
)

check(
  "a `weight` tween reaches lineWidth",
  () => {
    const thickening = {
      ...line,
      tween: [{ property: "weight", to: 10, at: 0, duration: 10, easing: "linear" }],
    }
    const base = draw(line, MID).strokes[1].width
    const mid = draw(thickening, 5).strokes[1].width
    // 2 -> 10 linearly: half way is 6, three times the declared 2.
    return Math.abs(mid / base - 3) < 1e-9
  },
  () => {
    const base = draw(line, MID).strokes[1].width
    return Math.abs(draw(line, 5).strokes[1].width / base - 3) < 1e-9
  }
)

/* ── opacity ──────────────────────────────────────────────────────────── */

check(
  "an `opacity` tween scales the alpha rather than replacing it",
  () => {
    const fading = {
      ...line,
      tween: [{ property: "opacity", to: 0.5, at: 0, duration: 10, easing: "linear" }],
    }
    const base = draw(line, MID).strokes[1].alpha
    const half = draw(fading, 10).strokes[1].alpha
    return Math.abs(half - base * 0.5) < 1e-9
  },
  () => {
    const base = draw(line, MID).strokes[1].alpha
    return Math.abs(draw(line, 10).strokes[1].alpha - base * 0.5) < 1e-9
  }
)

check(
  "an element tweened to invisible is skipped, not drawn at zero",
  () => {
    const gone = {
      ...line,
      tween: [{ property: "opacity", to: 0, at: 0, duration: 2, easing: "linear" }],
    }
    return draw(gone, 10).strokes.length === 0
  },
  () => draw(line, 10).strokes.length === 0
)

/* ── fill_opacity ─────────────────────────────────────────────────────── */

check(
  "a `fill_opacity` tween reaches the fill",
  () => {
    const filling = {
      ...circle,
      tween: [
        { property: "fill_opacity", to: 0.8, at: 0, duration: 10, easing: "linear" },
      ],
    }
    const base = draw(circle, MID).fills[0].alpha
    const end = draw(filling, 10).fills[0].alpha
    // 0.1 -> 0.8 declared fill opacity, both scaled by the same window alpha.
    return Math.abs(end / base - 8) < 1e-6
  },
  () => {
    const base = draw(circle, MID).fills[0].alpha
    return Math.abs(draw(circle, 10).fills[0].alpha / base - 8) < 1e-6
  }
)

/* ── what is NOT wired ────────────────────────────────────────────────── */

/**
 * Pinned deliberately. These three are in the evaluator's property list and
 * no drawing path reads them yet. When one is wired, this fails and says so,
 * which is the point: a property that animates nothing must not be able to
 * sit in the list quietly, the way `kind: image` did.
 */
const NOT_WIRED = ["rotate", "scale", "value"]

for (const property of NOT_WIRED) {
  check(
    `\`${property}\` is still unwired (pinned, so wiring it fails here on purpose)`,
    () => {
      const subject = {
        ...line,
        tween: [{ property, to: 3, at: 0, duration: 10, easing: "linear" }],
      }
      const base = draw(line, MID)
      const got = draw(subject, 10)
      return (
        JSON.stringify(got.strokes) === JSON.stringify(base.strokes) &&
        JSON.stringify(got.path) === JSON.stringify(base.path)
      )
    },
    () => {
      const moved = {
        ...line,
        tween: [{ property: "weight", to: 9, at: 0, duration: 10, easing: "linear" }],
      }
      return (
        JSON.stringify(draw(moved, 10).strokes) ===
        JSON.stringify(draw(line, MID).strokes)
      )
    }
  )
}

check(
  `the registry lists ${TWEENABLE.length} properties, ${TWEENABLE.length - NOT_WIRED.length} of them wired`,
  () => NOT_WIRED.every((p) => TWEENABLE.includes(p as never)),
  () => NOT_WIRED.every((p) => p === "nonsense")
)

console.log(`\n${probes} assertions, ${failures} failed, ${blind} blind\n`)
process.exit(failures || blind ? 1 : 0)
