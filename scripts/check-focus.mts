/**
 * Focus: does a scene narrowing its attention actually quieten the rest?
 *
 * One scene of `the-execution-layer` holds 124 text elements, every one at
 * full strength from the moment it arrives, because there has never been a
 * way to say "these two, and quieten the rest". So the thing being checked
 * here is the alpha each element is drawn at - read off the canvas, not
 * inferred from the focus arithmetic, because the arithmetic being right is
 * not the same as the renderer using it.
 *
 * Three passes have to agree: shapes, labels, and the flow layer. If one of
 * them ignores focus, a dimmed scene keeps one element shouting - and it
 * would be the moving one, which draws the most attention of all.
 *
 *   node --experimental-strip-types scripts/check-focus.mts
 */
import { createRequire } from "node:module"

const require_ = createRequire(import.meta.url)
const { drawAnnotations, drawAnnotationLabels } = require_("../dist/draw-annotations.js")
const { drawFlow } = require_("../dist/draw-flow.js")
const { focusAt, focusStepsOf } = require_("../dist/flow.js")
const { lintGeoStory } = require_("../dist/lint.js")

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

/* ── a canvas that remembers what was drawn, and how loudly ───────────── */

function recorder() {
  const alphas = new Map<string, number>()
  const state: Record<string, unknown> = {
    font: "15px sans-serif", textAlign: "center", textBaseline: "middle",
    globalAlpha: 1, lineWidth: 1, lineCap: "", lineJoin: "",
    strokeStyle: "", fillStyle: "", shadowColor: "", shadowBlur: 0,
  }
  const stack: Array<Record<string, unknown>> = []
  const self = () => context as unknown as Record<string, unknown>
  /** The loudest alpha any call used, keyed by what was drawn. */
  const note = (key: string) => {
    const a = Number(self().globalAlpha)
    alphas.set(key, Math.max(alphas.get(key) ?? 0, a))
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
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    arc() {}, ellipse() {}, rect() {},
    fill() {
      note("fill")
    },
    stroke() {
      note("stroke")
    },
    fillText(text: string) {
      note(`text:${text}`)
    },
    strokeText() {},
    fillRect() {}, drawImage() {},
    translate() {}, rotate() {}, scale() {}, setLineDash() {}, clip() {},
    createLinearGradient: () => ({ addColorStop() {} }),
  }
  return { context: context as unknown as CanvasRenderingContext2D, alphas }
}

const FRAME = { width: 1920, height: 1080 }
const SCALE = 1.5

/** Alpha the label for `id` was drawn at, or null when it was not drawn. */
function labelAlpha(
  annotations: unknown[],
  scenes: unknown,
  now: number,
  text: string
): number | null {
  const { context, alphas } = recorder()
  drawAnnotationLabels(context, annotations as never, scenes as never, now, null, SCALE, 14, FRAME)
  return alphas.get(`text:${text}`) ?? null
}

/** Alpha the shape pass stroked at, for a single-annotation run. */
function strokeAlpha(annotation: unknown, scenes: unknown, now: number): number | null {
  const { context, alphas } = recorder()
  drawAnnotations(context, [annotation] as never, scenes as never, now, null, SCALE, 14, FRAME)
  return alphas.get("stroke") ?? null
}

/** Alpha the flow pass stroked at. */
function flowAlpha(annotation: unknown, scenes: unknown, now: number): number | null {
  const { context, alphas } = recorder()
  drawFlow(context, [annotation] as never, scenes as never, now, null, SCALE, FRAME)
  return alphas.get("stroke") ?? null
}

const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol

/* ── the cast ─────────────────────────────────────────────────────────── */

const subject = {
  id: "star",
  kind: "text",
  space: "canvas",
  label: "THE POINT",
  geometry: { type: "Point", coordinates: [50, 40] },
  style: { color: "#E6F4FA" },
}
const chorus = {
  id: "rest",
  kind: "text",
  space: "canvas",
  label: "context",
  geometry: { type: "Point", coordinates: [50, 60] },
  style: { color: "#90A4AE" },
}

/** Mid-scene, well clear of the half-second fades at each end. */
const MID = 10

const plain = [{ id: "s", start: 0, end: 20, annotationIds: ["star", "rest"] }]
const focused = [
  {
    ...plain[0],
    focus: focusStepsOf({ focus: [{ at: 5, emphasize: ["star"], dim: 0.25 }] }),
  },
]

console.log("\nfocus, read off the canvas\n")

/* ── the arithmetic ───────────────────────────────────────────────────── */

check(
  "a scene with no focus leaves everything at full strength",
  () => focusAt(subject, plain, MID) === 1 && focusAt(chorus, plain, MID) === 1,
  () => focusAt(chorus, focused, MID) === 1
)

check(
  "before the step is due, nothing is dimmed",
  () => focusAt(chorus, focused, 4.9) === 1,
  () => focusAt(chorus, focused, 6) === 1
)

check(
  "once due, the named element stays loud and the rest drop",
  () => focusAt(subject, focused, MID) === 1 && focusAt(chorus, focused, MID) === 0.25,
  () => focusAt(subject, focused, MID) === 0.25
)

check(
  "a later step replaces the earlier one",
  () => {
    const scenes = [
      {
        ...plain[0],
        focus: focusStepsOf({
          focus: [
            { at: 5, emphasize: ["star"], dim: 0.25 },
            { at: 10, emphasize: ["rest"], dim: 0.1 },
          ],
        }),
      },
    ]
    return (
      focusAt(subject, scenes, 12) === 0.1 && focusAt(chorus, scenes, 12) === 1
    )
  },
  () => {
    const scenes = [
      {
        ...plain[0],
        focus: focusStepsOf({ focus: [{ at: 5, emphasize: ["star"], dim: 0.25 }] }),
      },
    ]
    return focusAt(subject, scenes, 12) === 0.1
  }
)

check(
  "an empty `emphasize` hands the floor back rather than dimming everyone",
  () => {
    const scenes = [
      {
        ...plain[0],
        focus: focusStepsOf({
          focus: [
            { at: 5, emphasize: ["star"], dim: 0.25 },
            { at: 10, emphasize: [] },
          ],
        }),
      },
    ]
    return focusAt(chorus, scenes, 12) === 1
  },
  () => {
    const scenes = [
      {
        ...plain[0],
        focus: focusStepsOf({ focus: [{ at: 5, emphasize: ["star"], dim: 0.25 }] }),
      },
    ]
    return focusAt(chorus, scenes, 12) === 1
  }
)

check(
  "steps written out of order are still read in time order",
  () => {
    const scenes = [
      {
        ...plain[0],
        focus: focusStepsOf({
          focus: [
            { at: 10, emphasize: ["rest"], dim: 0.1 },
            { at: 5, emphasize: ["star"], dim: 0.25 },
          ],
        }),
      },
    ]
    return focusAt(chorus, scenes, 7) === 0.25 && focusAt(chorus, scenes, 12) === 1
  },
  () => {
    const scenes = [
      {
        ...plain[0],
        focus: focusStepsOf({ focus: [{ at: 5, emphasize: ["star"], dim: 0.25 }] }),
      },
    ]
    return focusAt(chorus, scenes, 7) === 0.25 && focusAt(chorus, scenes, 12) === 1
  }
)

check(
  "an out-of-range dim falls back rather than inverting or over-driving",
  () => {
    const over = focusStepsOf({ focus: [{ at: 0, emphasize: ["star"], dim: 4 }] })
    const under = focusStepsOf({ focus: [{ at: 0, emphasize: ["star"], dim: -1 }] })
    return over[0].dim === 0.25 && under[0].dim === 0.25
  },
  () => focusStepsOf({ focus: [{ at: 0, emphasize: ["star"], dim: 4 }] })[0].dim === 4
)

check(
  "only the scene on screen dims: an element spanning scenes is not dimmed by all of them",
  () => {
    // `star` runs through both scenes; only the second narrows attention.
    const two = [
      { id: "s1", start: 0, end: 10, annotationIds: ["star", "rest"] },
      {
        id: "s2",
        start: 10,
        end: 20,
        annotationIds: ["star", "rest"],
        focus: focusStepsOf({ focus: [{ at: 0, emphasize: ["rest"], dim: 0.2 }] }),
      },
    ]
    return focusAt(subject, two, 5) === 1 && focusAt(subject, two, 15) === 0.2
  },
  () => {
    const two = [
      { id: "s1", start: 0, end: 10, annotationIds: ["star", "rest"] },
      { id: "s2", start: 10, end: 20, annotationIds: ["star", "rest"] },
    ]
    return focusAt(subject, two, 5) === 1 && focusAt(subject, two, 15) === 0.2
  }
)

/* ── all three passes obey it ─────────────────────────────────────────── */

check(
  "the label pass dims the words",
  () => {
    const loud = labelAlpha([subject, chorus], plain, MID, "context")
    const quiet = labelAlpha([subject, chorus], focused, MID, "context")
    const kept = labelAlpha([subject, chorus], focused, MID, "THE POINT")
    const full = labelAlpha([subject, chorus], plain, MID, "THE POINT")
    return (
      loud !== null && quiet !== null && near(quiet, loud * 0.25) && near(kept!, full!)
    )
  },
  () => {
    const loud = labelAlpha([subject, chorus], plain, MID, "context")
    const quiet = labelAlpha([subject, chorus], plain, MID, "context")
    return near(quiet!, loud! * 0.25)
  }
)

{
  const line = {
    id: "rest",
    kind: "line",
    space: "canvas",
    smooth: false,
    geometry: { type: "LineString", coordinates: [[10, 50], [90, 50]] },
    style: { color: "#4FC3F7", weight: 3 },
  }
  check(
    "the shape pass dims a line",
    () => {
      const loud = strokeAlpha(line, plain, MID)
      const quiet = strokeAlpha(line, focused, MID)
      return loud !== null && quiet !== null && near(quiet, loud * 0.25)
    },
    () => {
      const loud = strokeAlpha(line, plain, MID)
      return near(strokeAlpha(line, plain, MID)!, loud! * 0.25)
    }
  )

  const flowing = {
    ...line,
    animate: { direction: "forward", speed: 100, reveal: 1, particles: 0, particle: "none" },
  }
  check(
    "the flow pass dims an animated line, which would otherwise shout through a dimmed scene",
    () => {
      const loud = flowAlpha(flowing, plain, MID)
      const quiet = flowAlpha(flowing, focused, MID)
      return loud !== null && quiet !== null && near(quiet, loud * 0.25)
    },
    () => {
      const loud = flowAlpha(flowing, plain, MID)
      return near(flowAlpha(flowing, plain, MID)!, loud! * 0.25)
    }
  )
}

/* ── the linter ───────────────────────────────────────────────────────── */

function docWith(focus: unknown) {
  return {
    name: "probe",
    version: "1.0.0",
    profile: "geostory",
    story: { title: "probe" },
    settings: { default_space: "canvas", default_duration: 20 },
    basemaps: [], audio: [], media: [], layers: [], places: [],
    annotations: [subject, chorus],
    scenes: [
      {
        id: "s",
        sequence: 1,
        title: "s",
        annotation_ids: ["star", "rest"],
        timing: { mode: "fixed", intended: 20 },
        content: { caption: "c" },
        focus,
      },
    ],
    attribution: ["probe"],
  }
}
const rulesFor = (focus: unknown) =>
  (lintGeoStory(docWith(focus) as never) as Array<{ rule: string }>).map((f) => f.rule)

check(
  "emphasising an id that is not in the scene is an error",
  () => rulesFor([{ at: 0, emphasize: ["nobody"] }]).includes("focus-outside-scene"),
  () => rulesFor([{ at: 0, emphasize: ["star"] }]).includes("focus-outside-scene")
)

check(
  "a dim outside 0 to 1 is reported",
  () => rulesFor([{ at: 0, emphasize: ["star"], dim: 4 }]).includes("focus-dim-out-of-range"),
  () => rulesFor([{ at: 0, emphasize: ["star"], dim: 0.3 }]).includes("focus-dim-out-of-range")
)

check(
  "a step that begins after the scene ends is reported",
  () => rulesFor([{ at: 40, emphasize: ["star"] }]).includes("focus-after-the-scene"),
  () => rulesFor([{ at: 4, emphasize: ["star"] }]).includes("focus-after-the-scene")
)

check(
  "a focus that is not a list is reported rather than silently ignored",
  () => rulesFor({ at: 0, emphasize: ["star"] }).includes("focus-not-a-list"),
  () => rulesFor([{ at: 0, emphasize: ["star"] }]).includes("focus-not-a-list")
)

check(
  "dim 1 is reported as doing nothing",
  () => rulesFor([{ at: 0, emphasize: ["star"], dim: 1 }]).includes("focus-dims-nothing"),
  () => rulesFor([{ at: 0, emphasize: ["star"], dim: 0.4 }]).includes("focus-dims-nothing")
)

check(
  "a correct focus produces no complaints",
  () => !rulesFor([{ at: 2, emphasize: ["star"], dim: 0.25 }]).some((r) => r.startsWith("focus")),
  () => !rulesFor([{ at: 2, emphasize: ["ghost"], dim: 9 }]).some((r) => r.startsWith("focus"))
)

console.log(`\n${probes} assertions, ${failures} failed, ${blind} blind\n`)
process.exit(failures || blind ? 1 : 0)
