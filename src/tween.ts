/**
 * One place where a value changes over time.
 *
 * THE PROBLEM THIS SOLVES. Until now an element could arrive and then nothing
 * about it could ever change again. An entrance yields an opacity, a dx/dy
 * offset, a text-reveal fraction and a progress number, and once it completes
 * the element is frozen for the rest of its window. The only property the
 * renderer interpolated over time was the geographic camera - and the twenty
 * canvas films have no camera, so in practice nothing moved at all.
 *
 * The films show what that cost. 224 of the 272 `animate` blocks across them
 * set `particles: 0`: they declare a whole particle flow purely to borrow its
 * draw-in, then switch the particles off. A marker that should travel a ruler
 * is instead a separate marker per scene. A number that should count cannot.
 *
 * So: a property track, and one function that evaluates it. Everything that
 * animates is meant to route through here - element tweens, group transforms,
 * the canvas camera, chart series - so that easing, repetition and the
 * meaning of `at` are defined once instead of per feature.
 *
 * ON `at`. Relative to the element's window start, exactly like `enter.delay`.
 * A tween written at `at: 4` happens four seconds after the element appears,
 * wherever its scenes put it in the film. Absolute seconds would break the
 * moment a scene is inserted above it, which is the same reasoning that makes
 * an annotation's window derive from the scenes listing it.
 *
 * ON THE FIELD NAME. Not `animate` - that is the flow block, and
 * `drawAnnotations` skips anything carrying it while `drawFlow` claims it.
 * Not `enter`/`exit`, which are arrival and departure. `tween`, which is free.
 *
 * Nothing here is reached by a document that does not use it: `tweenedAt`
 * returns an empty object when an element declares no tween, and every caller
 * falls back to the value it already had.
 */

/* ── easing ───────────────────────────────────────────────────────────── */

export const EASINGS = [
  "linear",
  "ease-in",
  "ease-out",
  "ease-in-out",
  "spring",
  "bounce",
] as const

export type Easing = (typeof EASINGS)[number]

/**
 * `ease-out` and `ease-in-out` are the curves already in the renderer.
 *
 * `easeOut` was in entrance.ts and `easeInOut` was written out twice, in
 * raster.ts and flow.ts. They are transcribed here unchanged so that moving
 * every caller onto this module cannot alter a single existing frame - which
 * the film regression check then proves rather than assumes.
 */
const CURVES: Record<Easing, (t: number) => number> = {
  linear: (t) => t,
  "ease-in": (t) => t * t * t,
  "ease-out": (t) => 1 - Math.pow(1 - t, 3),
  "ease-in-out": (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),

  /**
   * Overshoots and settles. A damped oscillation rather than a spring
   * simulation: the point is that it passes its target and comes back, which
   * is what makes a marker landing on a tick read as physical.
   */
  spring: (t) =>
    t <= 0
      ? 0
      : t >= 1
        ? 1
        : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1,

  /** Lands, bounces twice, settles. The standard piecewise curve. */
  bounce: (t) => {
    const n = 7.5625
    const d = 2.75
    if (t < 1 / d) return n * t * t
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375
    return n * (t -= 2.625 / d) * t + 0.984375
  },
}

/** Unknown names ease out rather than throwing: a typo should still animate. */
export function easingFor(name?: unknown): (t: number) => number {
  return CURVES[name as Easing] ?? CURVES["ease-out"]
}

/* ── values ───────────────────────────────────────────────────────────── */

/** What a tween can carry: a number, a point, or a colour. */
export type TweenValue = number | [number, number] | string

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
const RGB = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i

/** A colour as [r, g, b, a], or null when it is not one we can mix. */
function rgbaOf(value: string): [number, number, number, number] | null {
  const hex = HEX.exec(value.trim())
  if (hex) {
    const body = hex[1]
    const wide =
      body.length === 3
        ? body
            .split("")
            .map((c) => c + c)
            .join("")
        : body
    return [
      parseInt(wide.slice(0, 2), 16),
      parseInt(wide.slice(2, 4), 16),
      parseInt(wide.slice(4, 6), 16),
      1,
    ]
  }
  const rgb = RGB.exec(value.trim())
  if (rgb) {
    return [
      Number(rgb[1]),
      Number(rgb[2]),
      Number(rgb[3]),
      rgb[4] === undefined ? 1 : Number(rgb[4]),
    ]
  }
  return null
}

const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)))

/**
 * Between two values, at `t`.
 *
 * A named colour or a gradient string cannot be mixed, so rather than
 * producing nonsense it STEPS: `from` until the tween completes, then `to`.
 * Predictable beats approximately-interpolated, and the linter can say so.
 */
export function mix(from: TweenValue, to: TweenValue, t: number): TweenValue {
  if (typeof from === "number" && typeof to === "number") {
    return from + (to - from) * t
  }
  if (Array.isArray(from) && Array.isArray(to)) {
    return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
  }
  if (typeof from === "string" && typeof to === "string") {
    const a = rgbaOf(from)
    const b = rgbaOf(to)
    if (!a || !b) return t >= 1 ? to : from
    const [r, g, bl, al] = [0, 1, 2, 3].map((i) => a[i] + (b[i] - a[i]) * t)
    return al >= 1
      ? `rgb(${clamp255(r)}, ${clamp255(g)}, ${clamp255(bl)})`
      : `rgba(${clamp255(r)}, ${clamp255(g)}, ${clamp255(bl)}, ${Math.round(al * 1000) / 1000})`
  }
  // Mismatched kinds: nothing sensible to do but arrive at the end.
  return t >= 1 ? to : from
}

/* ── tracks ───────────────────────────────────────────────────────────── */

/** Properties a tween may address. Anything else is reported, not drawn. */
export const TWEENABLE = [
  "pos",
  "radius",
  "opacity",
  "color",
  "weight",
  "fill_opacity",
  "rotate",
  "scale",
  "value",
] as const

export type TweenProperty = (typeof TWEENABLE)[number]

export interface Repeat {
  /** How many times the tween runs. 0 or absent means once. */
  count?: number
  /** Run every other pass backwards, so it returns rather than snapping. */
  alternate?: boolean
}

export interface Tween {
  property: string
  /** Absent means "from whatever the element already is". */
  from?: TweenValue
  to: TweenValue
  /** Seconds after the element appears. Absent means immediately. */
  at: number
  duration: number
  easing?: string
  repeat?: Repeat
}

const DEFAULT_DURATION = 0.6

/** The declared tracks on an element, normalised. Unusable entries are dropped. */
export function tweensOf(subject: unknown): Tween[] {
  const raw = (subject as { tween?: unknown } | null)?.tween
  if (!Array.isArray(raw)) return []

  const tweens: Tween[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue
    const block = entry as Record<string, unknown>
    if (typeof block.property !== "string") continue
    if (block.to === undefined) continue

    const duration = Number(block.duration)
    const repeat = block.repeat as Repeat | undefined
    tweens.push({
      property: block.property,
      from: block.from as TweenValue | undefined,
      to: block.to as TweenValue,
      at: Math.max(0, Number(block.at) || 0),
      duration:
        Number.isFinite(duration) && duration > 0 ? duration : DEFAULT_DURATION,
      easing: typeof block.easing === "string" ? block.easing : undefined,
      repeat:
        repeat && typeof repeat === "object"
          ? {
              count: Math.max(0, Number(repeat.count) || 0),
              alternate: repeat.alternate === true,
            }
          : undefined,
    })
  }
  return tweens
}

/**
 * How far through a tween we are at `elapsed`, as an eased 0..1 - or null
 * when it has not started yet, which means the caller should not apply it.
 *
 * Past the end it stays at 1. A tween is a change that happened, not a
 * window the element is only itself inside of.
 */
export function phaseOf(tween: Tween, elapsed: number): number | null {
  const since = elapsed - tween.at
  if (since < 0) return null

  const passes = tween.repeat?.count ?? 0
  let t: number
  if (passes > 1) {
    const span = tween.duration * passes
    if (since >= span) {
      // Finished. An alternating tween with an even number of passes ends
      // back where it began, which is the whole reason to alternate.
      t = passes % 2 === 0 && tween.repeat?.alternate ? 0 : 1
    } else {
      const pass = Math.floor(since / tween.duration)
      const within = (since % tween.duration) / tween.duration
      t = tween.repeat?.alternate && pass % 2 === 1 ? 1 - within : within
    }
  } else {
    t = Math.min(1, since / tween.duration)
  }

  return easingFor(tween.easing)(t)
}

/** One tween's value at `elapsed`, given what the element is without it. */
export function valueAt(
  tween: Tween,
  elapsed: number,
  base: TweenValue
): TweenValue | null {
  const t = phaseOf(tween, elapsed)
  if (t === null) return null
  return mix(tween.from ?? base, tween.to, t)
}

export type Tweened = Partial<Record<string, TweenValue>>

/**
 * Every tweened property of an element at one instant.
 *
 * `base` supplies what each property is when the document says nothing, so a
 * tween with no `from` moves from the element's own declared value rather
 * than from zero. Later tracks on the same property win, which makes a list
 * of tweens read top to bottom like the rest of the format.
 */
export function tweenedAt(
  subject: unknown,
  window_: { start: number; end: number },
  now: number,
  base: Tweened = {}
): Tweened {
  const tweens = tweensOf(subject)
  if (!tweens.length) return {}

  const elapsed = now - window_.start
  const out: Tweened = {}
  for (const tween of tweens) {
    const from = tween.from ?? out[tween.property] ?? base[tween.property]
    if (from === undefined && tween.from === undefined) {
      // Nothing to move from, so there is no motion to describe. Snapping to
      // `to` would be a silent guess; leaving it alone keeps the element as
      // the document drew it and lets the linter report the omission.
      continue
    }
    const value = valueAt(tween, elapsed, from as TweenValue)
    if (value !== null) out[tween.property] = value
  }
  return out
}

/* ── stroke-on ────────────────────────────────────────────────────────── */

export interface Draw {
  at: number
  duration: number
  easing?: string
}

const DEFAULT_DRAW = 1

/**
 * `draw`: a line that strokes itself on, without a particle flow.
 *
 * This is the single most-wanted thing in the existing films, and the
 * evidence is unambiguous: 224 of their 272 `animate` blocks set
 * `particles: 0`. An author who wants a line to appear progressively has had
 * to declare a particle system and then turn the particles off, which also
 * routes the line through `drawFlow` and gives it that pass's own casing,
 * opacity curve and fade-out whether or not it wanted them.
 *
 * `animate` is untouched and still supported. This is the plain way to say
 * the plain thing.
 */
export function drawOf(subject: unknown): Draw | null {
  const raw = (subject as { draw?: unknown } | null)?.draw
  if (raw === undefined || raw === null || raw === false) return null

  // `draw: true` and `draw: 2` are both reasonable shorthands to read.
  if (raw === true) return { at: 0, duration: DEFAULT_DRAW }
  if (typeof raw === "number") {
    return { at: 0, duration: raw > 0 ? raw : DEFAULT_DRAW }
  }
  if (typeof raw !== "object") return null

  const block = raw as { at?: unknown; duration?: unknown; easing?: unknown }
  const duration = Number(block.duration)
  return {
    at: Math.max(0, Number(block.at) || 0),
    duration:
      Number.isFinite(duration) && duration > 0 ? duration : DEFAULT_DRAW,
    easing: typeof block.easing === "string" ? block.easing : undefined,
  }
}

/**
 * How much of the path to stroke at `now`, 0 to 1.
 *
 * Before it is due, nothing is drawn - not the whole line at zero opacity,
 * and not the whole line waiting to be revealed. A line that has not started
 * drawing is not on the frame.
 */
export function drawnAt(
  draw: Draw,
  window_: { start: number; end: number },
  now: number
): number {
  const since = now - window_.start - draw.at
  if (since < 0) return 0
  if (since >= draw.duration) return 1
  return easingFor(draw.easing ?? "ease-in-out")(since / draw.duration)
}
