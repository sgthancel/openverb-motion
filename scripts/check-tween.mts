/**
 * The timeline evaluator, checked against what it replaces.
 *
 * Two jobs here, and the second matters more than the first.
 *
 * The first is the ordinary one: does a tween produce the right value at the
 * right moment, does a repeat return to its start when it alternates, does a
 * stroke-on reach exactly 1 and not 1.0000001.
 *
 * The second is that `ease-out` and `ease-in-out` are not new curves. They
 * were already in the renderer - `easeOut` in entrance.ts, and `easeInOut`
 * written out twice, in raster.ts and flow.ts - and every existing frame was
 * drawn with them. So they are asserted against the original formulas,
 * transcribed here independently. If the consolidation drifted, twenty films
 * would move and this says so before the film check has to.
 *
 * Each assertion is followed by a probe proving it can fail, because an
 * assertion that cannot fail is decoration. That is the discipline the
 * `kind: image` gap came from ignoring: the code looked right and nothing
 * executed it.
 *
 *   node --experimental-strip-types scripts/check-tween.mts
 */
import { createRequire } from "node:module"

const require_ = createRequire(import.meta.url)
const tween = require_("../dist/tween.js") as typeof import("../src/tween.ts")
const {
  EASINGS,
  easingFor,
  mix,
  tweensOf,
  phaseOf,
  valueAt,
  tweenedAt,
  drawOf,
  drawnAt,
  TWEENABLE,
} = tween

let failures = 0
let probes = 0
let blind = 0

const fail = (why: string) => {
  failures++
  console.log(`  FAIL  ${why}`)
}
const ok = (what: string) => console.log(`  ok    ${what}`)

/**
 * Assert, then prove the assertion was capable of failing.
 *
 * `holds` is the real check. `brokenHolds` runs the same comparison against a
 * deliberately wrong input: if it still passes, the assertion is blind and
 * that is reported as loudly as a failure.
 */
function check(what: string, holds: () => boolean, brokenHolds: () => boolean) {
  probes++
  if (!holds()) {
    fail(what)
    return
  }
  if (brokenHolds()) {
    blind++
    console.log(`  BLIND ${what} - passes even when broken, so it proves nothing`)
    return
  }
  ok(what)
}

const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol

console.log("\nthe timeline evaluator\n")

/* ── the curves that already existed ──────────────────────────────────── */

// Transcribed from the originals, independently of the module under test.
const originalEaseOut = (t: number) => 1 - Math.pow(1 - t, 3)
const originalEaseInOut = (t: number) =>
  t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2

{
  const samples = Array.from({ length: 101 }, (_, i) => i / 100)
  const worstOut = Math.max(
    ...samples.map((t) => Math.abs(easingFor("ease-out")(t) - originalEaseOut(t)))
  )
  const worstInOut = Math.max(
    ...samples.map((t) => Math.abs(easingFor("ease-in-out")(t) - originalEaseInOut(t)))
  )

  check(
    `ease-out is entrance.ts's own curve (worst ${worstOut.toExponential(1)})`,
    () => worstOut === 0,
    () => Math.max(...samples.map((t) => Math.abs(easingFor("linear")(t) - originalEaseOut(t)))) === 0
  )
  check(
    `ease-in-out is raster.ts's and flow.ts's curve (worst ${worstInOut.toExponential(1)})`,
    () => worstInOut === 0,
    () => Math.max(...samples.map((t) => Math.abs(easingFor("linear")(t) - originalEaseInOut(t)))) === 0
  )
}

/* ── every curve is well-formed ───────────────────────────────────────── */

for (const name of EASINGS) {
  const curve = easingFor(name)
  check(
    `${name} runs 0 to 1`,
    () => near(curve(0), 0) && near(curve(1), 1),
    // A curve that ignored its argument would be caught by this.
    () => near(0.5, 0) && near(0.5, 1)
  )
}

{
  // Spring is the one that is SUPPOSED to pass its target and come back. If
  // it did not, asking for a spring would get an ease-out with extra steps.
  const peak = Math.max(
    ...Array.from({ length: 200 }, (_, i) => easingFor("spring")(i / 199))
  )
  check(
    `spring overshoots (peak ${peak.toFixed(4)})`,
    () => peak > 1.01,
    () => Math.max(...Array.from({ length: 200 }, (_, i) => easingFor("ease-out")(i / 199))) > 1.01
  )

  // Bounce must NOT exceed 1: it lands and settles, it does not fly off.
  const bouncePeak = Math.max(
    ...Array.from({ length: 200 }, (_, i) => easingFor("bounce")(i / 199))
  )
  check(
    `bounce stays within 1 (peak ${bouncePeak.toFixed(6)})`,
    () => bouncePeak <= 1 + 1e-12,
    () => Math.max(...Array.from({ length: 200 }, (_, i) => easingFor("spring")(i / 199))) <= 1 + 1e-12
  )
}

check(
  "an unknown easing name falls back rather than throwing",
  () => near(easingFor("wobble")(0.4), originalEaseOut(0.4)),
  () => near(easingFor("linear")(0.4), originalEaseOut(0.4))
)

/* ── mixing values ────────────────────────────────────────────────────── */

check(
  "numbers interpolate",
  () => mix(0, 10, 0.25) === 2.5,
  () => mix(0, 10, 0.25) === 10
)

check(
  "points interpolate on both axes",
  () => {
    const p = mix([10, 18], [90, 18], 0.5) as [number, number]
    return p[0] === 50 && p[1] === 18
  },
  () => {
    const p = mix([10, 18], [90, 18], 0.5) as [number, number]
    return p[0] === 10 && p[1] === 18
  }
)

check(
  "hex colours interpolate, long and short form alike",
  () => mix("#000000", "#ffffff", 0.5) === "rgb(128, 128, 128)" &&
        mix("#000", "#fff", 0.5) === "rgb(128, 128, 128)",
  () => mix("#000000", "#ffffff", 0.5) === "#000000"
)

check(
  "rgba carries alpha through",
  () => mix("rgba(0,0,0,0)", "rgba(255,255,255,1)", 0.5) === "rgba(128, 128, 128, 0.5)",
  () => mix("rgba(0,0,0,0)", "rgba(255,255,255,1)", 0.5) === "rgb(128, 128, 128)"
)

check(
  "an unmixable colour steps instead of inventing a value",
  () => mix("red", "blue", 0.4) === "red" && mix("red", "blue", 1) === "blue",
  () => mix("red", "blue", 0.4) === "blue"
)

/* ── reading a track ──────────────────────────────────────────────────── */

check(
  "a track with no `to` is dropped rather than half-read",
  () => tweensOf({ tween: [{ property: "radius" }] }).length === 0,
  () => tweensOf({ tween: [{ property: "radius", to: 5 }] }).length === 0
)

check(
  "a track with no `property` is dropped",
  () => tweensOf({ tween: [{ to: 5 }] }).length === 0,
  () => tweensOf({ tween: [{ property: "radius", to: 5 }] }).length === 0
)

check(
  "a bare `to` gets a default duration rather than zero",
  () => tweensOf({ tween: [{ property: "radius", to: 5 }] })[0].duration > 0,
  () => tweensOf({ tween: [{ property: "radius", to: 5, duration: 0 }] })[0].duration === 0
)

/* ── phase ────────────────────────────────────────────────────────────── */

const simple = tweensOf({
  tween: [{ property: "pos", to: [90, 18], at: 4, duration: 20, easing: "linear" }],
})[0]

check(
  "a tween has not started before its `at`",
  () => phaseOf(simple, 3.99) === null,
  () => phaseOf(simple, 4.5) === null
)

check(
  "a tween is exactly half way at half its duration",
  () => near(phaseOf(simple, 14)!, 0.5),
  () => near(phaseOf(simple, 14)!, 1)
)

check(
  "a tween holds at 1 after it finishes, rather than restarting",
  () => phaseOf(simple, 24)! === 1 && phaseOf(simple, 900)! === 1,
  () => phaseOf(simple, 900)! === 0
)

{
  const thrice = tweensOf({
    tween: [
      {
        property: "radius",
        to: 3.5,
        at: 0,
        duration: 1,
        easing: "linear",
        repeat: { count: 3 },
      },
    ],
  })[0]
  check(
    "a repeating tween runs for count x duration",
    () => near(phaseOf(thrice, 0.5)!, 0.5) && near(phaseOf(thrice, 1.5)!, 0.5) && phaseOf(thrice, 3.5)! === 1,
    () => phaseOf(thrice, 1.5)! === 1
  )

  const there_and_back = tweensOf({
    tween: [
      {
        property: "radius",
        to: 3.5,
        at: 0,
        duration: 1,
        easing: "linear",
        repeat: { count: 2, alternate: true },
      },
    ],
  })[0]
  check(
    "an alternating tween with an even count ends where it began",
    () => near(phaseOf(there_and_back, 0.5)!, 0.5) &&
          near(phaseOf(there_and_back, 1.5)!, 0.5) &&
          phaseOf(there_and_back, 2.5)! === 0,
    () => phaseOf(there_and_back, 2.5)! === 1
  )
}

/* ── values over a window ─────────────────────────────────────────────── */

const WINDOW = { start: 10, end: 80 }

check(
  "a tween with no `from` moves from the element's own value",
  () => {
    const got = tweenedAt(
      { tween: [{ property: "radius", to: 10, at: 0, duration: 2, easing: "linear" }] },
      WINDOW,
      11,
      { radius: 2 }
    )
    return got.radius === 6
  },
  () => {
    const got = tweenedAt(
      { tween: [{ property: "radius", to: 10, at: 0, duration: 2, easing: "linear" }] },
      WINDOW,
      11,
      { radius: 2 }
    )
    return got.radius === 10
  }
)

check(
  "`at` is relative to the element's window, not the film",
  () => {
    const t = { tween: [{ property: "radius", to: 10, at: 1, duration: 2, easing: "linear" }] }
    // Window starts at 10, so `at: 1` is t=11 absolute. At t=11 nothing has
    // elapsed; at t=12 it is half way.
    return tweenedAt(t, WINDOW, 11, { radius: 0 }).radius === 0 &&
           tweenedAt(t, WINDOW, 12, { radius: 0 }).radius === 5
  },
  () => {
    const t = { tween: [{ property: "radius", to: 10, at: 1, duration: 2, easing: "linear" }] }
    return tweenedAt(t, WINDOW, 1, { radius: 0 }).radius === 0 &&
           tweenedAt(t, WINDOW, 2, { radius: 0 }).radius === 5
  }
)

check(
  "an element declaring no tween is left completely alone",
  () => Object.keys(tweenedAt({ kind: "text" }, WINDOW, 40, { radius: 2 })).length === 0,
  () => Object.keys(tweenedAt({ tween: [{ property: "radius", to: 9 }] }, WINDOW, 40, { radius: 2 })).length === 0
)

check(
  "a tween with nothing to move from is skipped, not snapped to its target",
  () => {
    const got = tweenedAt(
      { tween: [{ property: "weight", to: 8, at: 0, duration: 1 }] },
      WINDOW,
      40,
      {} // no base value for `weight`
    )
    return got.weight === undefined
  },
  () => {
    const got = tweenedAt(
      { tween: [{ property: "weight", to: 8, at: 0, duration: 1 }] },
      WINDOW,
      40,
      { weight: 2 }
    )
    return got.weight === undefined
  }
)

check(
  "a later track on the same property wins",
  () => {
    const got = tweenedAt(
      {
        tween: [
          { property: "radius", to: 5, at: 0, duration: 1, easing: "linear" },
          { property: "radius", to: 20, at: 0, duration: 1, easing: "linear" },
        ],
      },
      WINDOW,
      80,
      { radius: 1 }
    )
    return got.radius === 20
  },
  () => {
    const got = tweenedAt(
      {
        tween: [
          { property: "radius", to: 5, at: 0, duration: 1, easing: "linear" },
          { property: "radius", to: 20, at: 0, duration: 1, easing: "linear" },
        ],
      },
      WINDOW,
      80,
      { radius: 1 }
    )
    return got.radius === 5
  }
)

check(
  `every tweenable property is named (${TWEENABLE.length})`,
  () => TWEENABLE.includes("pos") && TWEENABLE.includes("value") && TWEENABLE.length >= 9,
  () => TWEENABLE.length >= 99
)

/* ── stroke-on ────────────────────────────────────────────────────────── */

check(
  "`draw` is absent unless asked for",
  () => drawOf({ kind: "line" }) === null && drawOf({ draw: false }) === null,
  () => drawOf({ draw: { at: 1 } }) === null
)

check(
  "`draw: true` and `draw: <seconds>` are both readable",
  () => drawOf({ draw: true })!.duration > 0 && drawOf({ draw: 2 })!.duration === 2,
  () => drawOf({ draw: 2 })!.duration === 99
)

{
  const draw = drawOf({ draw: { at: 16, duration: 1.6, easing: "linear" } })!
  check(
    "nothing is drawn before a stroke-on is due",
    () => drawnAt(draw, WINDOW, 10 + 15.9) === 0,
    () => drawnAt(draw, WINDOW, 10 + 16.8) === 0
  )
  check(
    "a stroke-on is half drawn half way through",
    () => near(drawnAt(draw, WINDOW, 10 + 16.8), 0.5),
    () => near(drawnAt(draw, WINDOW, 10 + 16.8), 1)
  )
  check(
    "a stroke-on reaches exactly 1 and stays there",
    () => drawnAt(draw, WINDOW, 10 + 17.6) === 1 && drawnAt(draw, WINDOW, 79) === 1,
    () => drawnAt(draw, WINDOW, 79) === 0
  )
  check(
    "a stroke-on never leaves 0..1",
    () => {
      for (let i = 0; i <= 400; i++) {
        const v = drawnAt(draw, WINDOW, 10 + (i / 400) * 70)
        if (v < 0 || v > 1) return false
      }
      return true
    },
    // The same sweep against a curve that overshoots must NOT stay in range.
    () => {
      const springy = drawOf({ draw: { at: 0, duration: 2, easing: "spring" } })!
      for (let i = 0; i <= 400; i++) {
        const v = drawnAt(springy, WINDOW, 10 + (i / 400) * 4)
        if (v > 1) return false
      }
      return true
    }
  )
}

/* ── report ───────────────────────────────────────────────────────────── */

console.log(
  `\n${probes} assertions, ${failures} failed, ${blind} blind\n`
)
process.exit(failures || blind ? 1 : 0)
