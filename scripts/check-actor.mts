/**
 * The figure, checked where it actually matters.
 *
 * THE INVARIANT THIS FILE EXISTS FOR: one person across a whole film.
 *
 * It would be easy to write a character system where "sitting" and "walking"
 * are two drawings that happen to use the same colours. They would look fine
 * side by side and wrong in sequence, because the viewer reads limb length
 * as identity - a man whose arms are shorter when he sits is a different man.
 * So the first thing asserted here is not that a pose looks right. It is that
 * every pose has the same arms, the same legs and the same head as every
 * other, to the last decimal.
 *
 * The rest follows from that: a pose must still be distinguishable from the
 * others, a facing must actually mirror, a pose timeline must carry forward
 * what it does not change, and the renderer must put the thing on a canvas
 * rather than merely computing it.
 *
 *   node --experimental-strip-types scripts/check-actor.mts
 */
import { createRequire } from "node:module"

const require_ = createRequire(import.meta.url)
const { POSES, EXPRESSIONS, figureFor, walkPhase } = require_("../dist/actor.js")
const { actorAt, poseStepsOf, drawActor, actorOf } = require_("../dist/draw-actor.js")
const { drawAnnotations } = require_("../dist/draw-annotations.js")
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

type P = { x: number; y: number }
const span = (a: P, b: P) => Math.hypot(b.x - a.x, b.y - a.y)
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol

/** Every limb segment of a figure, as lengths. */
function bones(figure: {
  arms: P[][]
  legs: P[][]
  head: { r: number }
}): number[] {
  const out: number[] = [figure.head.r]
  for (const limb of [...figure.arms, ...figure.legs]) {
    for (let i = 1; i < limb.length; i++) out.push(span(limb[i - 1], limb[i]))
  }
  return out.map((v) => Math.round(v * 1e9) / 1e9)
}

const specFor = (pose: string, facing = "front", expression = "neutral", phase = 0) =>
  figureFor({ pose, facing, expression, phase })

console.log("\nthe figure\n")

/* ── one person, every pose ───────────────────────────────────────────── */

{
  const reference = bones(specFor("stand"))
  const wrong: string[] = []
  for (const pose of POSES) {
    const got = bones(specFor(pose))
    if (JSON.stringify(got) !== JSON.stringify(reference)) wrong.push(pose)
  }
  check(
    `all ${POSES.length} poses have identical limb lengths (${reference.length} measurements)`,
    () => wrong.length === 0,
    // A figure scaled by its pose would break this, which is the point.
    () => {
      const tall = bones(specFor("stand"))
      tall[1] *= 1.0001
      return JSON.stringify(tall) === JSON.stringify(reference)
    }
  )
}

check(
  "a profile keeps the same limb lengths as a front view",
  () =>
    JSON.stringify(bones(specFor("stand", "right"))) ===
    JSON.stringify(bones(specFor("stand", "front"))),
  () => JSON.stringify(bones(specFor("stand", "right"))) === JSON.stringify([1, 2, 3])
)

/* ── and still a different pose ───────────────────────────────────────── */

{
  const shapes = new Map<string, string>()
  for (const pose of POSES) {
    // The JOINT POSITIONS, not the lengths: same bones, different arrangement.
    const f = specFor(pose, "right")
    shapes.set(
      pose,
      JSON.stringify([f.arms, f.legs, f.head.centre].map((v) => JSON.stringify(v)))
    )
  }
  const unique = new Set(shapes.values())
  check(
    `all ${POSES.length} poses are arranged differently from one another`,
    () => unique.size === POSES.length,
    () => new Set([specFor("stand"), specFor("stand")].map(() => "same")).size === POSES.length
  )
}

check(
  "a seated pose brings a seat with it, and a standing one does not",
  () => Boolean(specFor("sit").seat) && !specFor("stand").seat && !specFor("walk").seat,
  () => Boolean(specFor("stand").seat)
)

/* ── nobody hovers ────────────────────────────────────────────────────── */

/**
 * The feet land on the base, in every pose, exactly.
 *
 * This is here because they did not. The legs were short enough that a
 * standing figure's heels stopped at 0.775 of its own height, and the poses
 * that fold the legs stopped higher still - so every person in the film was
 * walking a quarter of their body above the ground, and the chair under a
 * sitting one hung in mid-air beside them. It is the kind of fault that is
 * invisible in a pose sheet with no floor in it and obvious the moment
 * something is drawn to stand on.
 */
{
  const floating: string[] = []
  for (const pose of POSES) {
    for (const facing of ["front", "left", "right"]) {
      const f = specFor(pose, facing)
      const lowest = Math.max(
        ...[...f.legs, ...f.feet].flat().map((p: P) => p.y)
      )
      if (!near(lowest, 1, 1e-9)) floating.push(`${pose}/${facing} at ${lowest.toFixed(3)}`)
    }
  }
  check(
    `every pose stands on the base, all ${POSES.length} x 3 of them`,
    () => floating.length === 0,
    // A figure whose feet stop short must NOT pass this.
    () => near(0.775, 1, 1e-9)
  )
}

check(
  "a chair's legs reach the floor, not just the figure's feet",
  () => {
    for (const pose of ["sit", "drive", "lean"]) {
      const seat = specFor(pose, "right").seat
      if (!seat) return false
      if (!near(Math.max(...seat.map((p: P) => p.y)), 1, 1e-9)) return false
    }
    return true
  },
  () => near(0.76, 1, 1e-9)
)

check(
  "the chair is behind the figure, on whichever side it faces away from",
  () => {
    for (const facing of ["left", "right"] as const) {
      const f = specFor("sit", facing)
      const sign = facing === "right" ? 1 : -1
      const back = f.seat![0].x
      const knee = f.legs[1][1].x
      // Facing right: the backrest is to the left of the knee, and the knee
      // is forward of it. Mirrored for left. A chair in front of the sitter
      // fails this, which is what it looked like before the seat was built
      // from the grounded hip.
      if ((knee - back) * sign <= 0) return false
    }
    return true
  },
  // The same comparison with the sign inverted must not hold.
  () => {
    const f = specFor("sit", "right")
    return (f.legs[1][1].x - f.seat![0].x) * -1 > 0
  }
)

/* ── a face from the side ─────────────────────────────────────────────── */

check(
  "a profile has a nose that stands out past the skull",
  () => {
    for (const facing of ["left", "right"] as const) {
      const f = specFor("stand", facing)
      if (!f.profile) return false
      const sign = facing === "right" ? 1 : -1
      // The furthest-forward point of the outline must sit outside the circle
      // the front view would have drawn, or there is no nose on the face.
      const reach = Math.max(
        ...f.profile.map((p: P) => (p.x - f.head.centre.x) * sign)
      )
      if (reach <= f.head.r * 1.05) return false
    }
    return true
  },
  // A plain circle, which is what the side view used to be, must fail this.
  () => {
    const f = specFor("stand", "front")
    return f.profile !== undefined
  }
)

check(
  "a front view has no profile outline, because a circle is right there",
  () => specFor("stand", "front").profile === undefined && specFor("stand", "front").ear === undefined,
  () => specFor("stand", "right").profile === undefined
)

check(
  "the ear sits behind the eye rather than beside it",
  () => {
    const f = specFor("stand", "right")
    // Eye forward of the head centre, ear behind it, and not the same size.
    return f.ear!.x < f.head.centre.x && f.eyes[0].x > f.head.centre.x
  },
  () => {
    const f = specFor("stand", "right")
    return f.ear!.x > f.head.centre.x && f.eyes[0].x > f.head.centre.x
  }
)

/* ── facing ───────────────────────────────────────────────────────────── */

check(
  "left and right are mirror images of each other",
  () => {
    const right = specFor("reach", "right")
    const left = specFor("reach", "left")
    // The reaching hand goes opposite ways; the figure is otherwise the same.
    const handR = right.arms[1][right.arms[1].length - 1]
    const handL = left.arms[1][left.arms[1].length - 1]
    return near(handR.x, -handL.x, 1e-9) && near(handR.y, handL.y, 1e-9)
  },
  () => {
    const a = specFor("reach", "right")
    const hand = a.arms[1][a.arms[1].length - 1]
    return near(hand.x, -hand.x, 1e-9)
  }
)

check(
  "a profile shows one eye and a front view shows two",
  () => specFor("stand", "right").eyes.length === 1 && specFor("stand", "front").eyes.length === 2,
  () => specFor("stand", "front").eyes.length === 1
)

/* ── expression ───────────────────────────────────────────────────────── */

check(
  `all ${EXPRESSIONS.length} expressions reach the mouth`,
  () => {
    const mouths = new Set(
      EXPRESSIONS.map((e: string) => JSON.stringify(specFor("stand", "front", e).mouth))
    )
    // neutral and thinking share a flat mouth; happy and tired differ.
    return mouths.size >= 3
  },
  () => new Set([1]).size >= 3
)

/* ── the walk ─────────────────────────────────────────────────────────── */

check(
  "a walk cycle returns to where it began",
  () => near(walkPhase(0), walkPhase(1 / 1.1), 1e-9),
  () => near(walkPhase(0), walkPhase(0.3), 1e-9)
)

check(
  "a walk moves the legs as it goes",
  () => {
    const a = JSON.stringify(specFor("walk", "right", "neutral", 0).legs)
    const b = JSON.stringify(specFor("walk", "right", "neutral", 0.25).legs)
    return a !== b
  },
  () => {
    const a = JSON.stringify(specFor("stand", "right").legs)
    const b = JSON.stringify(specFor("stand", "right").legs)
    return a !== b
  }
)

/* ── the pose timeline ────────────────────────────────────────────────── */

const cast = {
  kind: "actor",
  height: 30,
  pose: "stand",
  facing: "front",
  expression: "neutral",
  poses: [
    { at: 2, pose: "walk", facing: "right" },
    { at: 5, expression: "happy" },
    { at: 8, pose: "drive" },
  ],
}

check(
  "a pose timeline is read in time order",
  () => poseStepsOf({ poses: [{ at: 9 }, { at: 1 }] }).map((s: { at: number }) => s.at).join() === "1,9",
  () => poseStepsOf({ poses: [{ at: 9 }, { at: 1 }] }).map((s: { at: number }) => s.at).join() === "9,1"
)

check(
  "before the first step, the actor is as declared",
  () => {
    const at = actorAt(cast, 1)
    return at.pose === "stand" && at.facing === "front" && at.expression === "neutral"
  },
  () => actorAt(cast, 6).pose === "stand"
)

check(
  "a step carries forward what it does not change",
  () => {
    // At 6s: pose and facing from the 2s step, expression from the 5s step.
    const at = actorAt(cast, 6)
    return at.pose === "walk" && at.facing === "right" && at.expression === "happy"
  },
  () => {
    const at = actorAt(cast, 6)
    return at.pose === "walk" && at.facing === "front" && at.expression === "happy"
  }
)

check(
  "a later step replaces only the field it names",
  () => {
    const at = actorAt(cast, 9)
    // The 8s step changes the pose; facing and expression survive from before.
    return at.pose === "drive" && at.facing === "right" && at.expression === "happy"
  },
  () => {
    const at = actorAt(cast, 9)
    return at.pose === "drive" && at.facing === "front" && at.expression === "neutral"
  }
)

check(
  "an unknown pose falls back to standing rather than throwing",
  () => actorAt({ ...cast, pose: "moonwalk", poses: [] }, 0).pose === "stand",
  () => actorAt({ ...cast, pose: "walk", poses: [] }, 0).pose === "stand"
)

/* ── and it reaches a canvas ──────────────────────────────────────────── */

function drawn(annotation: unknown, now: number) {
  let calls = 0
  const bump = () => {
    calls++
  }
  const context: Record<string, unknown> = {
    font: "15px sans-serif", textAlign: "center", textBaseline: "middle",
    globalAlpha: 1, lineWidth: 1, lineCap: "", lineJoin: "",
    strokeStyle: "", fillStyle: "", shadowColor: "", shadowBlur: 0,
    save() {}, restore() {},
    measureText: (t: string) => ({ width: t.length * 8 }),
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    arc: bump, ellipse() {}, rect() {}, fill: bump, stroke: bump,
    fillRect() {}, fillText: bump, strokeText() {}, drawImage() {},
    translate() {}, rotate() {}, scale() {}, setLineDash() {}, clip() {},
    createLinearGradient: () => ({ addColorStop() {} }),
  }
  drawAnnotations(
    context as never,
    [annotation] as never,
    [{ id: "s", start: 0, end: 20, annotationIds: ["a"] }] as never,
    now,
    null,
    1.5,
    14,
    { width: 1920, height: 1080 }
  )
  return calls
}

const onFrame = {
  id: "a",
  kind: "actor",
  space: "canvas",
  height: 30,
  facing: "right",
  pose: "stand",
  geometry: { type: "Point", coordinates: [50, 80] },
}

check(
  "an actor draws on the canvas, not just in the arithmetic",
  () => drawn(onFrame, 10) > 10,
  () => drawn({ ...onFrame, kind: "nonsense" }, 10) > 10
)

check(
  "an actor too small to see is skipped rather than drawn as a dot",
  () => drawn({ ...onFrame, height: 0.05 }, 10) === 0,
  () => drawn(onFrame, 10) === 0
)

check(
  "a `pos` tween moves the figure, so a walk goes somewhere",
  () => {
    const travelling = {
      ...onFrame,
      tween: [{ property: "pos", to: [90, 80], at: 0, duration: 10, easing: "linear" }],
    }
    const early = drawnAt(travelling, 1)
    const late = drawnAt(travelling, 9)
    return Math.abs(late - early) > 400
  },
  () => {
    const early = drawnAt(onFrame, 1)
    const late = drawnAt(onFrame, 9)
    return Math.abs(late - early) > 400
  }
)

/** Where the figure's head was drawn, in device x. */
function drawnAt(annotation: unknown, now: number): number {
  let headX = 0
  let best = 0
  const context: Record<string, unknown> = {
    font: "15px sans-serif", textAlign: "center", textBaseline: "middle",
    globalAlpha: 1, lineWidth: 1, lineCap: "", lineJoin: "",
    strokeStyle: "", fillStyle: "", shadowColor: "", shadowBlur: 0,
    save() {}, restore() {},
    measureText: (t: string) => ({ width: t.length * 8 }),
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    arc(x: number, _y: number, r: number) {
      // The head is the biggest circle in a figure.
      if (r > best) {
        best = r
        headX = x
      }
    },
    ellipse() {}, rect() {}, fill() {}, stroke() {}, fillRect() {},
    fillText() {}, strokeText() {}, drawImage() {},
    translate() {}, rotate() {}, scale() {}, setLineDash() {}, clip() {},
    createLinearGradient: () => ({ addColorStop() {} }),
  }
  drawAnnotations(
    context as never,
    [annotation] as never,
    [{ id: "s", start: 0, end: 20, annotationIds: ["a"] }] as never,
    now,
    null,
    1.5,
    14,
    { width: 1920, height: 1080 }
  )
  return headX
}

check(
  "`actorOf` refuses anything that is not an actor",
  () => actorOf({ kind: "circle" } as never, 1, 0) === null,
  () => actorOf({ kind: "actor" } as never, 1, 0) === null
)

/** A context that accepts everything and remembers nothing. */
const quiet = () =>
  new Proxy(
    {},
    {
      get: (_t, key) => (typeof key === "string" && key === "measureText"
        ? (s: string) => ({ width: s.length * 8 })
        : () => undefined),
      set: () => true,
    }
  ) as never

check(
  "`drawActor` refuses geometry it cannot stand on",
  () => {
    const resolved = actorOf(onFrame as never, 1, 0)
    const noPoint = { ...onFrame, geometry: { type: "LineString", coordinates: [[1, 2]] } }
    return (
      drawActor(quiet(), noPoint as never, resolved, (() => ({ x: 0, y: 0 })) as never, { width: 100, height: 100 }, 1) === null
    )
  },
  () => {
    const resolved = actorOf(onFrame as never, 1, 0)
    return (
      drawActor(quiet(), onFrame as never, resolved, (() => ({ x: 0, y: 0 })) as never, { width: 100, height: 100 }, 1) === null
    )
  }
)

/* ── the linter ───────────────────────────────────────────────────────── */

function docWith(annotation: Record<string, unknown>) {
  return {
    name: "probe", version: "1.0.0", profile: "geostory",
    story: { title: "probe" },
    settings: { default_space: "canvas", default_duration: 20 },
    basemaps: [], audio: [], media: [], layers: [], places: [],
    annotations: [annotation],
    scenes: [{
      id: "s", sequence: 1, title: "s", annotation_ids: ["a"],
      timing: { mode: "fixed", intended: 20 }, content: { caption: "c" },
    }],
    attribution: ["probe"],
  }
}
const rulesFor = (a: Record<string, unknown>) =>
  (lintGeoStory(docWith(a) as never) as Array<{ rule: string }>).map((f) => f.rule)

check(
  "a misspelled pose is reported rather than silently standing still",
  () => rulesFor({ ...onFrame, pose: "moonwalk" }).includes("unknown-pose"),
  () => rulesFor(onFrame).includes("unknown-pose")
)

check(
  "a misspelled pose inside a timeline step is reported too",
  () => rulesFor({ ...onFrame, poses: [{ at: 1, pose: "sprint" }] }).includes("unknown-pose"),
  () => rulesFor({ ...onFrame, poses: [{ at: 1, pose: "walk" }] }).includes("unknown-pose")
)

check(
  "a misspelled facing and expression are reported",
  () => {
    const rules = rulesFor({ ...onFrame, facing: "backwards", expression: "smug" })
    return rules.includes("unknown-facing") && rules.includes("unknown-expression")
  },
  () => rulesFor(onFrame).includes("unknown-facing")
)

check(
  "an actor on a line instead of a point is an error",
  () =>
    rulesFor({ ...onFrame, geometry: { type: "LineString", coordinates: [[1, 2], [3, 4]] } })
      .includes("actor-needs-a-point"),
  () => rulesFor(onFrame).includes("actor-needs-a-point")
)

check(
  "`poses` on something that is not an actor is reported",
  () =>
    rulesFor({ id: "a", kind: "marker", geometry: { type: "Point", coordinates: [5, 5] }, poses: [{ at: 1, pose: "walk" }] })
      .includes("poses-on-a-non-actor"),
  () => rulesFor({ ...onFrame, poses: [{ at: 1, pose: "walk" }] }).includes("poses-on-a-non-actor")
)

check(
  "a pose step that changes nothing is reported",
  () => rulesFor({ ...onFrame, poses: [{ at: 1 }] }).includes("pose-step-changes-nothing"),
  () => rulesFor({ ...onFrame, poses: [{ at: 1, pose: "walk" }] }).includes("pose-step-changes-nothing")
)

check(
  "a correct actor produces no complaints",
  () =>
    !rulesFor({ ...onFrame, poses: [{ at: 1, pose: "walk", facing: "left" }] })
      .some((r) => r.includes("pose") || r.includes("actor") || r.includes("facing")),
  () => !rulesFor({ ...onFrame, pose: "moonwalk" }).some((r) => r.includes("pose"))
)

console.log(`\n${probes} assertions, ${failures} failed, ${blind} blind\n`)
process.exit(failures || blind ? 1 : 0)
