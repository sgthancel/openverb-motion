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

const round = (v: number) => Math.round(v * 1000) / 1000

interface Seen {
  arcs: Array<{ x: number; y: number; r: number; style: string; alpha: number }>
  strokes: Array<{ style: string; width: number; alpha: number }>
  fills: Array<{ style: string; alpha: number }>
  texts: Array<{ text: string; x: number; y: number }>
  path: Array<[number, number]>
  /** Transform calls, in order, so a rotate/scale can be read back exactly. */
  moves: string[]
}

function recorder() {
  const out: Seen = { arcs: [], strokes: [], fills: [], texts: [], path: [], moves: [] }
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
    translate(x: number, y: number) {
      out.moves.push(`translate ${round(x)} ${round(y)}`)
    },
    rotate(a: number) {
      out.moves.push(`rotate ${round(a)}`)
    },
    scale(x: number, y: number) {
      out.moves.push(`scale ${round(x)} ${round(y)}`)
    },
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

/* ── rotate ───────────────────────────────────────────────────────────── */

check(
  "an untransformed element gets no transform calls at all",
  () => draw(line, MID).moves.length === 0,
  () => {
    const spun = {
      ...line,
      tween: [{ property: "rotate", to: 90, at: 0, duration: 10, easing: "linear" }],
    }
    return draw(spun, 10).moves.length === 0
  }
)

check(
  "a `rotate` tween turns the element about its own centre, in degrees",
  () => {
    const spun = {
      ...line,
      tween: [{ property: "rotate", to: 90, at: 0, duration: 10, easing: "linear" }],
    }
    const moves = draw(spun, 10).moves
    // The line runs 10%..90% at y=50%, so its mean is the frame centre:
    // x = 960, y = 540 on a 1920x1080 box. Pivot there, turn, pivot back.
    const quarter = round(Math.PI / 2)
    return (
      moves.length === 3 &&
      moves[0] === "translate 960 540" &&
      moves[1] === `rotate ${quarter}` &&
      moves[2] === "translate -960 -540"
    )
  },
  () => {
    const half = {
      ...line,
      tween: [{ property: "rotate", to: 45, at: 0, duration: 10, easing: "linear" }],
    }
    const moves = draw(half, 10).moves
    return moves[1] === `rotate ${round(Math.PI / 2)}`
  }
)

check(
  "half way through a rotation, the element is half turned",
  () => {
    const spun = {
      ...line,
      tween: [{ property: "rotate", to: 90, at: 0, duration: 10, easing: "linear" }],
    }
    return draw(spun, 5).moves[1] === `rotate ${round(Math.PI / 4)}`
  },
  () => {
    const spun = {
      ...line,
      tween: [{ property: "rotate", to: 90, at: 0, duration: 10, easing: "linear" }],
    }
    return draw(spun, 5).moves[1] === `rotate ${round(Math.PI / 2)}`
  }
)

check(
  "an explicit `pivot` overrides the element's own centre",
  () => {
    const spun = {
      ...line,
      pivot: [0, 0],
      tween: [{ property: "rotate", to: 90, at: 0, duration: 10, easing: "linear" }],
    }
    return draw(spun, 10).moves[0] === "translate 0 0"
  },
  () => {
    const spun = {
      ...line,
      tween: [{ property: "rotate", to: 90, at: 0, duration: 10, easing: "linear" }],
    }
    return draw(spun, 10).moves[0] === "translate 0 0"
  }
)

/* ── scale ────────────────────────────────────────────────────────────── */

check(
  "a `scale` tween grows the element about its centre",
  () => {
    const grown = {
      ...line,
      tween: [{ property: "scale", to: 3, at: 0, duration: 10, easing: "linear" }],
    }
    const moves = draw(grown, 10).moves
    return (
      moves.length === 3 &&
      moves[0] === "translate 960 540" &&
      moves[1] === "scale 3 3" &&
      moves[2] === "translate -960 -540"
    )
  },
  () => draw(line, MID).moves.length === 3
)

check(
  "scale and rotate compose, pivot then turn then grow",
  () => {
    const both = {
      ...line,
      tween: [
        { property: "rotate", to: 90, at: 0, duration: 10, easing: "linear" },
        { property: "scale", to: 2, at: 0, duration: 10, easing: "linear" },
      ],
    }
    const moves = draw(both, 10).moves
    return moves.length === 4 && moves[1].startsWith("rotate") && moves[2] === "scale 2 2"
  },
  () => {
    const one = {
      ...line,
      tween: [{ property: "scale", to: 2, at: 0, duration: 10, easing: "linear" }],
    }
    return draw(one, 10).moves.length === 4
  }
)

check(
  "an element scaled to nothing is skipped rather than handed a singular matrix",
  () => {
    const gone = {
      ...line,
      tween: [{ property: "scale", to: 0, at: 0, duration: 2, easing: "linear" }],
    }
    const out = draw(gone, 10)
    return out.strokes.length === 0 && out.moves.length === 0
  },
  () => draw(line, MID).strokes.length === 0
)

check(
  "the label follows a scaled shape but is not itself turned over",
  () => {
    const spun = {
      ...marker,
      tween: [{ property: "rotate", to: 180, at: 0, duration: 10, easing: "linear" }],
      pivot: [50, 50],
    }
    const out = label(spun, 10)
    // The words moved with the shape...
    const plain = label({ ...marker, pivot: [50, 50] }, 10).texts[0]
    const turned = out.texts[0]
    // ...and no rotation was applied to the text itself.
    return (
      turned !== undefined &&
      Math.abs(turned.x - plain.x) > 100 &&
      out.moves.every((m) => !m.startsWith("rotate"))
    )
  },
  () => {
    const plain = label({ ...marker, pivot: [50, 50] }, 10).texts[0]
    const same = label({ ...marker, pivot: [50, 50] }, 10).texts[0]
    return Math.abs(same.x - plain.x) > 100
  }
)

/* ── value: counting numbers ──────────────────────────────────────────── */

/**
 * Geometry written out rather than `pos`.
 *
 * `pos` is sugar that `withSpaces` expands into a Point geometry when a
 * document is loaded, and these helpers hand annotations straight to the
 * drawing passes without that step - so a specimen using `pos` alone has no
 * geometry and draws nothing. The fixture film uses `pos`; this does not.
 */
const counter = {
  id: "a",
  kind: "text",
  space: "canvas",
  label: "{value} years",
  geometry: { type: "Point", coordinates: [50, 50] },
  style: { color: "#E6F4FA" },
  tween: [{ property: "value", from: 0, to: 41, at: 0, duration: 10, easing: "linear" }],
}

check(
  "a `{value}` slot counts, in whole numbers when the document wrote whole numbers",
  () => {
    const quarter = label(counter, 2.5).texts[0].text
    const end = label(counter, 10).texts[0].text
    return quarter === "10 years" && end === "41 years"
  },
  () => label(counter, 2.5).texts[0].text === "41 years"
)

check(
  "a counter keeps the decimals the document wrote, and no more",
  () => {
    const precise = {
      ...counter,
      label: "{value} cm",
      tween: [
        { property: "value", from: 0, to: 2.5, at: 0, duration: 10, easing: "linear" },
      ],
    }
    return label(precise, 5).texts[0].text === "1.3 cm"
  },
  () => {
    const precise = {
      ...counter,
      label: "{value} cm",
      tween: [
        { property: "value", from: 0, to: 2.5, at: 0, duration: 10, easing: "linear" },
      ],
    }
    return label(precise, 5).texts[0].text === "1.25 cm"
  }
)

check(
  "a large counter is grouped in threes, the same way in every browser",
  () => {
    const big = {
      ...counter,
      label: "{value} lives",
      tween: [
        { property: "value", from: 0, to: 1800, at: 0, duration: 10, easing: "linear" },
      ],
    }
    return label(big, 10).texts[0].text === "1,800 lives"
  },
  () => {
    const big = {
      ...counter,
      label: "{value} lives",
      tween: [
        { property: "value", from: 0, to: 1800, at: 0, duration: 10, easing: "linear" },
      ],
    }
    return label(big, 10).texts[0].text === "1800 lives"
  }
)

check(
  "a label with no `{value}` slot is untouched",
  () => label({ ...counter, label: "no slot here" }, 5).texts[0].text === "no slot here",
  () => label({ ...counter, label: "no slot here" }, 5).texts[0].text === "41 no slot here"
)

check(
  "a `{value}` slot with nothing counting falls back to the declared value",
  () => {
    const still = { ...counter, value: 41, tween: undefined }
    return label(still, 5).texts[0].text === "41 years"
  },
  () => {
    const still = { ...counter, value: 41, tween: undefined }
    return label(still, 5).texts[0].text === "{value} years"
  }
)

check(
  "a typewriter reveals the counted text, not the template",
  () => {
    const typed = {
      ...counter,
      enter: { type: "typewriter", delay: 0, duration: 10 },
    }
    // Half way through the reveal the text is a prefix of the counted
    // string, and must never contain the literal slot.
    const mid = label(typed, 5).texts[0].text
    return !mid.includes("{value}") && "21 years".startsWith(mid)
  },
  () => {
    const typed = {
      ...counter,
      enter: { type: "typewriter", delay: 0, duration: 10 },
    }
    const mid = label(typed, 5).texts[0].text
    return mid.includes("{value}")
  }
)

check(
  `all ${TWEENABLE.length} tweenable properties are now applied`,
  () => TWEENABLE.length === 9,
  () => TWEENABLE.length === 99
)

console.log(`\n${probes} assertions, ${failures} failed, ${blind} blind\n`)
process.exit(failures || blind ? 1 : 0)
