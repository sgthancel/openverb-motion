/**
 * Entrances and exits, against the renderer.
 *
 * TWO GAPS THIS CLOSES.
 *
 * The first was mine. The linter validates `enter.easing` and `exit.easing`
 * against the easing registry, and `stepOf` dropped the field on the floor.
 * A linter that approves a field the renderer ignores is worse than no
 * linter: it tells the author the thing works. So easing is asserted here on
 * both halves, by comparing against the curve it should have used.
 *
 * The second was older. The capability registry lists seven entrance types
 * and nothing executed any of them - the same shape as `kind: "image"`, just
 * in a vocabulary nobody had got round to checking. Every entry is now run
 * and has to produce an effect distinguishable from a plain fade.
 *
 *   node --experimental-strip-types scripts/check-entrance.mts
 */
import { createRequire } from "node:module"

const require_ = createRequire(import.meta.url)
const { entranceAt } = require_("../dist/entrance.js")
const { drawAnnotations, drawAnnotationLabels } = require_("../dist/draw-annotations.js")
const { easingFor } = require_("../dist/tween.js")
const { ENTRANCE_CAPABILITIES, namesOf } = require_("../dist/capabilities.js")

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

const FRAME = { width: 1920, height: 1080 }
const SCALE = 1.5
const WINDOW = { start: 0, end: 20 }
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol

console.log("\nentrances and exits\n")

/* ── every registered type does something ─────────────────────────────── */

/**
 * A fade is the baseline: it moves nothing and resizes nothing. Every other
 * type has to differ from it in some frame, or declaring it is a lie.
 */
const plainFade = entranceAt(
  { enter: { type: "fade", delay: 0, duration: 2 } },
  WINDOW,
  1,
  FRAME
)

for (const entry of ENTRANCE_CAPABILITIES) {
  const name = entry.name
  const got = entranceAt({ enter: { type: name, delay: 0, duration: 2 } }, WINDOW, 1, FRAME)

  if (!entry.drawn) {
    check(
      `"${name}" is recorded as not drawn, and does nothing`,
      () => JSON.stringify(got) === JSON.stringify(plainFade),
      () => JSON.stringify(got) !== JSON.stringify(plainFade)
    )
    continue
  }

  if (name === "fade") {
    check(
      `"fade" dims on the way in and moves nothing`,
      () => got.alpha > 0 && got.alpha < 1 && got.dx === 0 && got.dy === 0 && got.scale === 1,
      () => got.alpha === 1
    )
    continue
  }

  check(
    `"${name}" is distinguishable from a plain fade`,
    () => JSON.stringify(got) !== JSON.stringify(plainFade),
    // Comparing a fade to itself must NOT look like a difference.
    () => JSON.stringify(plainFade) !== JSON.stringify(plainFade)
  )
}

check(
  `the registry lists ${namesOf(ENTRANCE_CAPABILITIES).length} entrance types and every one was executed above`,
  () => ENTRANCE_CAPABILITIES.length >= 7 && namesOf(ENTRANCE_CAPABILITIES).includes("shrink"),
  () => ENTRANCE_CAPABILITIES.length >= 99
)

/* ── direction ────────────────────────────────────────────────────────── */

check(
  "`rise` arrives from below and settles at nothing",
  () => {
    const early = entranceAt({ enter: { type: "rise", duration: 2 } }, WINDOW, 0.2, FRAME)
    const done = entranceAt({ enter: { type: "rise", duration: 2 } }, WINDOW, 5, FRAME)
    return early.dy > 0 && near(done.dy, 0)
  },
  () => {
    const early = entranceAt({ enter: { type: "fall", duration: 2 } }, WINDOW, 0.2, FRAME)
    return early.dy > 0
  }
)

check(
  "`fall`, `left` and `right` each come from their own side",
  () => {
    const at = (type: string) =>
      entranceAt({ enter: { type, duration: 2 } }, WINDOW, 0.2, FRAME)
    return at("fall").dy < 0 && at("left").dx > 0 && at("right").dx < 0
  },
  () => {
    const at = (type: string) =>
      entranceAt({ enter: { type, duration: 2 } }, WINDOW, 0.2, FRAME)
    return at("fall").dy > 0 && at("left").dx > 0 && at("right").dx < 0
  }
)

/* ── easing, the field the linter was already validating ──────────────── */

check(
  "`enter.easing` is honoured rather than silently ignored",
  () => {
    const linear = entranceAt(
      { enter: { type: "fade", duration: 2, easing: "linear" } },
      WINDOW,
      1,
      FRAME
    )
    const dflt = entranceAt({ enter: { type: "fade", duration: 2 } }, WINDOW, 1, FRAME)
    // Half way: linear is 0.5, the ease-out default is 1-(1-0.5)^3 = 0.875.
    return near(linear.alpha, 0.5) && near(dflt.alpha, easingFor("ease-out")(0.5))
  },
  () => {
    const dflt = entranceAt({ enter: { type: "fade", duration: 2 } }, WINDOW, 1, FRAME)
    return near(dflt.alpha, 0.5)
  }
)

check(
  "the default entrance curve is unchanged, so nothing already written moves",
  () => {
    for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      const got = entranceAt({ enter: { type: "fade", duration: 2 } }, WINDOW, t * 2, FRAME)
      if (!near(got.alpha, easingFor("ease-out")(t))) return false
    }
    return true
  },
  () => {
    const got = entranceAt({ enter: { type: "fade", duration: 2 } }, WINDOW, 1, FRAME)
    return near(got.alpha, easingFor("linear")(0.5))
  }
)

check(
  "`exit.easing` is honoured too",
  () => {
    // An exit of 2s on a window ending at 20 begins at 18; half way is 19.
    const linear = entranceAt(
      { exit: { type: "fade", duration: 2, easing: "linear" } },
      WINDOW,
      19,
      FRAME
    )
    const dflt = entranceAt({ exit: { type: "fade", duration: 2 } }, WINDOW, 19, FRAME)
    return near(linear.alpha, 0.5) && near(dflt.alpha, 1 - easingFor("ease-out")(0.5))
  },
  () => {
    const dflt = entranceAt({ exit: { type: "fade", duration: 2 } }, WINDOW, 19, FRAME)
    return near(dflt.alpha, 0.5)
  }
)

check(
  "an unknown easing on an entrance falls back rather than throwing",
  () => {
    const got = entranceAt(
      { enter: { type: "fade", duration: 2, easing: "wobble" } },
      WINDOW,
      1,
      FRAME
    )
    return near(got.alpha, easingFor("ease-out")(0.5))
  },
  () => {
    const got = entranceAt(
      { enter: { type: "fade", duration: 2, easing: "linear" } },
      WINDOW,
      1,
      FRAME
    )
    return near(got.alpha, easingFor("ease-out")(0.5))
  }
)

/* ── shrink ───────────────────────────────────────────────────────────── */

check(
  "a `shrink` entrance grows into place",
  () => {
    const early = entranceAt(
      { enter: { type: "shrink", duration: 2, easing: "linear" } },
      WINDOW,
      0.5,
      FRAME
    )
    const done = entranceAt(
      { enter: { type: "shrink", duration: 2, easing: "linear" } },
      WINDOW,
      5,
      FRAME
    )
    return near(early.scale, 0.25) && near(done.scale, 1)
  },
  () => {
    const early = entranceAt(
      { enter: { type: "fade", duration: 2, easing: "linear" } },
      WINDOW,
      0.5,
      FRAME
    )
    return near(early.scale, 0.25)
  }
)

check(
  "a `shrink` exit collapses to nothing, and does not also fade to a ghost",
  () => {
    const half = entranceAt(
      { exit: { type: "shrink", duration: 2, easing: "linear" } },
      WINDOW,
      19,
      FRAME
    )
    const gone = entranceAt(
      { exit: { type: "shrink", duration: 2, easing: "linear" } },
      WINDOW,
      20,
      FRAME
    )
    return near(half.scale, 0.5) && near(half.alpha, 1) && near(gone.scale, 0)
  },
  () => {
    const half = entranceAt(
      { exit: { type: "fade", duration: 2, easing: "linear" } },
      WINDOW,
      19,
      FRAME
    )
    return near(half.scale, 0.5) && near(half.alpha, 1)
  }
)

/* ── and the renderer acts on it ──────────────────────────────────────── */

function recorder() {
  const out = { scales: [] as number[], strokes: 0, texts: [] as string[] }
  const state: Record<string, unknown> = {
    font: "15px sans-serif", textAlign: "center", textBaseline: "middle",
    globalAlpha: 1, lineWidth: 1, lineCap: "", lineJoin: "",
    strokeStyle: "", fillStyle: "", shadowColor: "", shadowBlur: 0,
  }
  const stack: Array<Record<string, unknown>> = []
  const self = () => context as unknown as Record<string, unknown>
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
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    arc() {}, ellipse() {}, rect() {}, fill() {}, fillRect() {}, drawImage() {},
    stroke() {
      out.strokes++
    },
    fillText(text: string) {
      out.texts.push(text)
    },
    strokeText() {},
    translate() {}, rotate() {},
    scale(x: number) {
      out.scales.push(Math.round(x * 1000) / 1000)
    },
    setLineDash() {}, clip() {},
    createLinearGradient: () => ({ addColorStop() {} }),
  }
  return { context: context as unknown as CanvasRenderingContext2D, out }
}

const SCENES: unknown = [{ id: "s", start: 0, end: 20, annotationIds: ["a"] }]
const line = {
  id: "a",
  kind: "line",
  space: "canvas",
  label: "going",
  smooth: false,
  geometry: { type: "LineString", coordinates: [[10, 50], [90, 50]] },
  style: { color: "#4FC3F7", weight: 3 },
}

function drawAt(annotation: unknown, now: number) {
  const r = recorder()
  drawAnnotations(r.context, [annotation] as never, SCENES as never, now, null, SCALE, 14, FRAME)
  drawAnnotationLabels(r.context, [annotation] as never, SCENES as never, now, null, SCALE, 14, FRAME)
  return r.out
}

check(
  "the renderer scales a shrinking element on the canvas",
  () => {
    const shrinking = {
      ...line,
      exit: { type: "shrink", duration: 2, easing: "linear" },
    }
    const out = drawAt(shrinking, 19)
    return out.scales.includes(0.5)
  },
  () => {
    const fading = { ...line, exit: { type: "fade", duration: 2, easing: "linear" } }
    return drawAt(fading, 19).scales.includes(0.5)
  }
)

check(
  "an element shrunk away is gone, shape and label alike",
  () => {
    const shrinking = {
      ...line,
      exit: { type: "shrink", duration: 2, easing: "linear" },
    }
    const out = drawAt(shrinking, 20)
    return out.strokes === 0 && out.texts.length === 0
  },
  () => {
    const out = drawAt(line, 10)
    return out.strokes === 0 && out.texts.length === 0
  }
)

check(
  "a shrink composes with a scale tween rather than overriding it",
  () => {
    const both = {
      ...line,
      exit: { type: "shrink", duration: 2, easing: "linear" },
      tween: [{ property: "scale", to: 2, at: 0, duration: 1, easing: "linear" }],
    }
    /*
     * Measured where the product is NOT 1. At 19.5 the exit is three
     * quarters done, so its own scale is 0.25, and the tween settled at 2:
     * the element is drawn at 0.5.
     *
     * An earlier version of this asserted at 19, where the product is
     * 2 x 0.5 = exactly 1 - and failed, because a net scale of 1 is the
     * identity and `applyTransform` rightly makes no call for it. The test
     * was wrong, not the renderer: it was asserting that a particular canvas
     * method gets called rather than that the element ends up the right size.
     */
    return drawAt(both, 19.5).scales.includes(0.5)
  },
  () => {
    const only = {
      ...line,
      tween: [{ property: "scale", to: 2, at: 0, duration: 1, easing: "linear" }],
    }
    return drawAt(only, 19.5).scales.includes(0.5)
  }
)

check(
  "a net scale of exactly 1 makes no transform call at all",
  () => {
    const cancelling = {
      ...line,
      exit: { type: "shrink", duration: 2, easing: "linear" },
      tween: [{ property: "scale", to: 2, at: 0, duration: 1, easing: "linear" }],
    }
    // 2 x 0.5 = 1: the identity, so nothing should be sent to the canvas.
    return drawAt(cancelling, 19).scales.length === 0
  },
  () => {
    const shrinking = {
      ...line,
      exit: { type: "shrink", duration: 2, easing: "linear" },
    }
    return drawAt(shrinking, 19).scales.length === 0
  }
)

console.log(`\n${probes} assertions, ${failures} failed, ${blind} blind\n`)
process.exit(failures || blind ? 1 : 0)
