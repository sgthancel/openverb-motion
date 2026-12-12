/**
 * What this renderer actually draws.
 *
 * WHY THIS EXISTS. `kind: "image"` is declared in the format, listed in this
 * renderer's own valid-kinds list under a comment saying the renderer draws
 * it, and nothing draws it. A document using it validates, lints clean, and
 * renders nothing - silently, for as long as nobody happens to look.
 *
 * The obvious fix is to make the schema reject it, and the obvious fix is
 * wrong: the format sets `additionalProperties: true` at every level and
 * requires unknown fields to round-trip, which is a guarantee worth more than
 * this check. A host that has never heard of a field must be able to read,
 * edit and write a document back without destroying what it did not
 * understand.
 *
 * So the knowledge lives here instead: one list per vocabulary, with `drawn`
 * saying whether this version puts it on a canvas. The linter reads it and
 * reports anything declared-but-undrawable as a named warning. Authoring
 * tools read it to know what they may emit. And a feature cannot be added to
 * the format side without either wiring it or admitting here that it is not
 * wired, which is the whole point.
 *
 * KEEPING IT HONEST. `drawn: false` is not a to-do list that may quietly rot.
 * The checks under scripts/ assert, for every entry, that a `drawn: true`
 * vocabulary item really does reach the canvas and that a `drawn: false` one
 * really does not - so this file cannot drift from the renderer in either
 * direction without a test going red.
 */

import { EXPRESSIONS, POSES } from "./actor"
import { EASINGS, TWEENABLE } from "./tween"

export interface Capability {
  name: string
  /** Does this version put it on a canvas? */
  drawn: boolean
  /** Said to the author when it is declared but not drawn. */
  note?: string
}

const yes = (name: string): Capability => ({ name, drawn: true })
const not = (name: string, note: string): Capability => ({ name, drawn: false, note })

/** Annotation kinds. */
export const KIND_CAPABILITIES: Capability[] = [
  yes("text"),
  yes("line"),
  yes("polygon"),
  yes("marker"),
  yes("circle"),
  yes("chart"),
  yes("actor"),
  not(
    "image",
    "This renderer does not draw an image annotation. Attach the picture through the document's `media` registry with `media_ids` on a scene, which is drawn."
  ),
]

/** Properties a `tween` may address. */
export const TWEEN_CAPABILITIES: Capability[] = [
  yes("pos"),
  yes("radius"),
  yes("opacity"),
  yes("color"),
  yes("weight"),
  yes("fill_opacity"),
  yes("rotate"),
  yes("scale"),
  yes("value"),
]

/** Entrance and exit types. */
export const ENTRANCE_CAPABILITIES: Capability[] = [
  yes("fade"),
  yes("rise"),
  yes("fall"),
  yes("left"),
  yes("right"),
  yes("typewriter"),
  yes("shrink"),
]

/** Easing curves, for `enter`, `exit`, `tween` and `draw`. */
export const EASING_CAPABILITIES: Capability[] = EASINGS.map((name) => yes(name))

/** Style keys the renderer reads. */
export const STYLE_CAPABILITIES: Capability[] = [
  yes("color"),
  yes("fill_color"),
  yes("fill_opacity"),
  yes("weight"),
  yes("dash"),
]

/**
 * Where a line may carry an arrowhead.
 *
 * Separate from `style` because it is not paint: it changes what is on the
 * end of the path. A closed polygon declines all of them - an arrowhead on
 * a shape that returns to its start points at nothing.
 */
export const ARROW_CAPABILITIES: Capability[] = [yes("start"), yes("end"), yes("both")]

/** Poses a figure can be arranged into. */
export const POSE_CAPABILITIES: Capability[] = POSES.map((name) => yes(name))

/** Faces a figure can wear. */
export const EXPRESSION_CAPABILITIES: Capability[] = EXPRESSIONS.map((name) => yes(name))

/** Which way a figure can be turned. */
export const FACING_CAPABILITIES: Capability[] = [yes("front"), yes("left"), yes("right")]

export interface Registry {
  /** The renderer version this registry describes. */
  version: string
  kinds: Capability[]
  tween: Capability[]
  entrances: Capability[]
  easings: Capability[]
  style: Capability[]
  arrow: Capability[]
  poses: Capability[]
  expressions: Capability[]
  facings: Capability[]
}

/**
 * The whole registry.
 *
 * `version` is the renderer's, not the format's: a document is portable, and
 * what varies between hosts is how much of it each one can draw.
 */
/**
 * Read from package.json rather than written here.
 *
 * It said 0.6.1 while the package said 0.7.0, and shipped that way: the one
 * file whose entire purpose is refusing to drift from the renderer had
 * drifted from its own version number. A hand-kept copy of a fact that is
 * already recorded somewhere is a copy that will be wrong eventually.
 */
const VERSION: string = (() => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return String(require("../package.json").version)
  } catch {
    return "unknown"
  }
})()

export const CAPABILITIES: Registry = {
  version: VERSION,
  kinds: KIND_CAPABILITIES,
  tween: TWEEN_CAPABILITIES,
  entrances: ENTRANCE_CAPABILITIES,
  easings: EASING_CAPABILITIES,
  style: STYLE_CAPABILITIES,
  arrow: ARROW_CAPABILITIES,
  poses: POSE_CAPABILITIES,
  expressions: EXPRESSION_CAPABILITIES,
  facings: FACING_CAPABILITIES,
}

const lookup = (list: Capability[], name: unknown): Capability | undefined =>
  list.find((entry) => entry.name === String(name))

/** Is this name drawn by this version? Unknown names are not. */
export function draws(list: Capability[], name: unknown): boolean {
  return lookup(list, name)?.drawn === true
}

/** The note for a declared-but-undrawn name, or null when it is fine. */
export function shortfall(list: Capability[], name: unknown): string | null {
  const entry = lookup(list, name)
  if (!entry) return null // unknown is a different complaint, with its own rule
  return entry.drawn ? null : (entry.note ?? "This renderer does not draw it.")
}

/** Every name in a vocabulary, drawn or not. */
export const namesOf = (list: Capability[]): string[] => list.map((e) => e.name)

/**
 * A guard against this file and the evaluator disagreeing.
 *
 * `TWEENABLE` is what the evaluator will compute; `TWEEN_CAPABILITIES` is what
 * the renderer will honour. They are allowed to differ in `drawn`, but a
 * property in one list and absent from the other is a bug in whichever was
 * edited alone - so it is checked rather than hoped for.
 */
export function registryDrift(): string[] {
  const complaints: string[] = []
  for (const name of TWEENABLE) {
    if (!lookup(TWEEN_CAPABILITIES, name)) {
      complaints.push(`${name} is tweenable but missing from the capability registry`)
    }
  }
  for (const entry of TWEEN_CAPABILITIES) {
    if (!(TWEENABLE as readonly string[]).includes(entry.name)) {
      complaints.push(`${entry.name} is in the registry but the evaluator cannot tween it`)
    }
  }
  return complaints
}
