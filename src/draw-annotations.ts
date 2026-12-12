/**
 * Drawing the annotations that do not move.
 *
 * The flow layer was built first, against the one bundled example that uses
 * `animate` - and nothing ever drew the others. Of the five examples shipped
 * with the app, two declare annotations that appeared nowhere: Transbay has a
 * walking-radius circle, a bus ramp and a tower marker, and Iceland has the
 * Surtsey exclusion zone. All four rendered as empty map.
 *
 * `animate` arrived in 0.2.0. A plain marker or a labelled line is the normal
 * way to annotate a story, and the normal way was the unimplemented one.
 *
 * Labels are drawn, not optional. "Salesforce Tower - 326 m" and "Closed to
 * all but research" are the content; a dot with no words is decoration.
 */
import type { GeoStoryAnnotation } from "@openverb/geostory"
import {
  annotationWindow,
  focusAt,
  smooth,
  measure,
  pointAt,
  type Point,
} from "./flow"
import type { FlowScene, Project } from "./draw-flow"
import {
  canvasProjector,
  canvasRadius,
  isCanvas,
  smoothingFor,
} from "./space"
import { entranceAt, revealText } from "./entrance"
import { DEFAULT_THEME, fontFor, type Theme } from "./theme"
import { chartOf, drawChart } from "./draw-chart"
import { actorOf, drawActor } from "./draw-actor"
import { drawOf, drawnAt, tweenedAt, type Tweened } from "./tween"

/**
 * Lay a path down, or the first `fraction` of one.
 *
 * At 1 this is the plain path every line has always drawn - same calls, same
 * order - so an annotation without `draw` is unaffected. Below 1 it walks the
 * measured length and finishes on an interpolated tip, which is how the flow
 * pass has always drawn its reveal; doing it the same way means a line looks
 * identical whether it draws itself on with `draw` or with a particle flow
 * that has its particles switched off.
 */
function tracePath(
  context: CanvasRenderingContext2D,
  points: Point[],
  fraction: number
): void {
  context.beginPath()
  context.moveTo(points[0].x, points[0].y)

  if (fraction >= 1) {
    for (let i = 1; i < points.length; i++) {
      context.lineTo(points[i].x, points[i].y)
    }
    return
  }

  const lengths = measure(points)
  const to = lengths[lengths.length - 1] * fraction
  for (let i = 1; i < points.length && lengths[i] <= to; i++) {
    context.lineTo(points[i].x, points[i].y)
  }
  const tip = pointAt(points, lengths, to)
  context.lineTo(tip.x, tip.y)
}

/**
 * The dash an element asks for, in canvas pixels.
 *
 * Written in the same units as `weight` - a notional pixel at 1080p - and
 * scaled here, so a dashed line looks the same at 720p and at 4K rather
 * than turning solid on a big frame and into dots on a small one.
 *
 * A survey plan distinguishes an easement from a boundary by dash alone,
 * and until now the format could say neither.
 */
function dashOf(annotation: GeoStoryAnnotation, scale: number): number[] {
  const style = (annotation as { style?: { dash?: unknown } }).style
  const asked = style?.dash
  if (!Array.isArray(asked)) return []
  const pattern = asked
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .map((n) => n * scale)
  // An all-zero pattern draws nothing at all in some engines and a solid
  // line in others. Neither is what the author meant, so it is no dash.
  return pattern.length && pattern.some((n) => n > 0) ? pattern : []
}

/** Where an arrowhead goes: on the end, the start, or both. */
type ArrowEnds = { start: boolean; end: boolean }

function arrowOf(annotation: GeoStoryAnnotation): ArrowEnds | null {
  const asked = (annotation as { arrow?: unknown }).arrow
  if (asked === true || asked === "end") return { start: false, end: true }
  if (asked === "start") return { start: true, end: false }
  if (asked === "both") return { start: true, end: true }
  return null
}

/**
 * A filled arrowhead at one end of a path.
 *
 * `fraction` is how much of the line has been drawn, so a head on a line
 * that is still drawing rides the tip rather than waiting at a destination
 * the line has not reached. That is the whole point of putting an arrow on
 * a `draw`: it should look like it is going somewhere.
 *
 * Sized from the stroke weight, because an arrowhead that does not grow
 * with its line stops looking like part of it.
 */
function drawArrowhead(
  context: CanvasRenderingContext2D,
  points: Point[],
  fraction: number,
  atStart: boolean,
  color: string,
  weight: number,
  scale: number,
  clearDash: boolean
): void {
  const lengths = measure(points)
  const total = lengths[lengths.length - 1]
  if (!(total > 0)) return

  const along = atStart ? 0 : total * Math.max(0, Math.min(1, fraction))
  const tip = pointAt(points, lengths, along)
  // A point just behind the tip gives the direction. Behind means towards
  // the start for an end arrow and towards the end for a start arrow, so
  // both heads point outwards.
  const back = Math.min(total, Math.max(0.5, weight * scale * 2))
  const from = pointAt(points, lengths, atStart ? Math.min(total, back) : Math.max(0, along - back))
  const dx = atStart ? from.x - tip.x : tip.x - from.x
  const dy = atStart ? from.y - tip.y : tip.y - from.y
  const hypot = Math.hypot(dx, dy)
  if (!(hypot > 0)) return

  const ux = dx / hypot
  const uy = dy / hypot
  const len = Math.max(5, weight * 3.2) * scale
  const half = Math.max(3, weight * 1.7) * scale
  const baseX = tip.x - ux * len
  const baseY = tip.y - uy * len

  context.beginPath()
  context.moveTo(tip.x, tip.y)
  context.lineTo(baseX - uy * half, baseY + ux * half)
  context.lineTo(baseX + uy * half, baseY - ux * half)
  context.closePath()
  // Solid, whatever the line's dash: a dashed arrowhead is a smear. Only
  // worth saying when a dash is actually set.
  if (clearDash) context.setLineDash([])
  context.fillStyle = color
  context.fill()
}

/** Style, with the format's optional fields resolved. */
interface Paint {
  color: string
  fill: string
  fillOpacity: number
  weight: number
}

/**
 * The style an element declares, before anything animates it.
 *
 * Kept separate from `paintOf` so a tween has a base to move FROM: a track
 * written `{ property: color, to: "#fff" }` with no `from` means "from
 * whatever this element already is", and this is where that is read.
 */
function declaredPaint(annotation: GeoStoryAnnotation): Paint {
  // fill_color is not in the published type but the examples use it, and the
  // format requires unknown fields to survive parsing - so it is here.
  const style = (annotation.style ?? {}) as {
    color?: string
    fill_color?: string
    fill_opacity?: number
    weight?: number
  }
  const color = style.color ?? "#4FC3F7"

  return {
    color,
    fill: style.fill_color ?? color,
    fillOpacity: Number(style.fill_opacity ?? 0.15),
    weight: Number(style.weight ?? 2),
  }
}

/**
 * The paint actually used this frame: what was declared, then whatever a
 * tween has moved since.
 *
 * `tweened` is empty for every element that declares no tween, which is all
 * 1,835 annotations in the existing films - so this returns the declared
 * paint unchanged and nothing already written moves.
 */
function paintOf(annotation: GeoStoryAnnotation, tweened: Tweened = {}): Paint {
  const base = declaredPaint(annotation)
  if (!Object.keys(tweened).length) return base

  const color = typeof tweened.color === "string" ? tweened.color : base.color
  return {
    color,
    // A tweened colour carries the fill with it unless the document named a
    // fill of its own, which is the same rule `fill_color` already follows.
    fill:
      typeof tweened.color === "string" && base.fill === base.color
        ? color
        : base.fill,
    fillOpacity:
      typeof tweened.fill_opacity === "number"
        ? tweened.fill_opacity
        : base.fillOpacity,
    weight: typeof tweened.weight === "number" ? tweened.weight : base.weight,
  }
}

/**
 * The coordinates a line or polygon is made of, as one flat list.
 *
 * Polygons are read ring by ring, holes included: a shape moves whole or it
 * tears.
 */
function ringsOf(geometry: {
  type?: string
  coordinates?: unknown
}): [number, number][][] {
  if (geometry.type === "Polygon") {
    return (geometry.coordinates as [number, number][][] | undefined) ?? []
  }
  if (geometry.type === "LineString") {
    return [(geometry.coordinates as [number, number][] | undefined) ?? []]
  }
  if (geometry.type === "MultiLineString") {
    return (geometry.coordinates as [number, number][][] | undefined) ?? []
  }
  return []
}

/** The mean of a shape's coordinates, in the document's own units. */
function middleOf(geometry: {
  type?: string
  coordinates?: unknown
}): [number, number] | null {
  let x = 0
  let y = 0
  let n = 0
  for (const ring of ringsOf(geometry)) {
    // A closed ring repeats its first point as its last. Counting that
    // vertex twice drags the mean towards whichever corner the author
    // happened to start at, so the same box written from a different corner
    // would move to a different place.
    const closed =
      ring.length > 1 &&
      Array.isArray(ring[0]) &&
      Array.isArray(ring[ring.length - 1]) &&
      Number(ring[0][0]) === Number(ring[ring.length - 1][0]) &&
      Number(ring[0][1]) === Number(ring[ring.length - 1][1])
    const upTo = closed ? ring.length - 1 : ring.length
    for (let i = 0; i < upTo; i++) {
      const point = ring[i]
      if (!Array.isArray(point) || point.length < 2) continue
      x += Number(point[0])
      y += Number(point[1])
      n++
    }
  }
  return n ? [x / n, y / n] : null
}

/**
 * A shape where a `pos` tween has put it.
 *
 * A point tween REPLACES the coordinate; a shape has no one coordinate to
 * replace, so the same `pos` is read as where its middle should be and every
 * coordinate shifts by the difference. That keeps one meaning for `pos`
 * across both - "where this element is" - and keeps the shape rigid, which
 * is what a box sliding out of an application has to do.
 *
 * Untweened elements are returned untouched, not copied: this runs for every
 * annotation of every frame.
 */
function placedGeometry(
  geometry: { type?: string; coordinates?: unknown },
  tweened: Tweened
): { type?: string; coordinates?: unknown } {
  const moved = tweened.pos
  if (!Array.isArray(moved) || moved.length !== 2) return geometry
  if (geometry.type === "Point") return geometry

  const middle = middleOf(geometry)
  if (!middle) return geometry

  const dx = Number(moved[0]) - middle[0]
  const dy = Number(moved[1]) - middle[1]
  if (!dx && !dy) return geometry

  const shift = (ring: [number, number][]) =>
    ring.map((point) =>
      Array.isArray(point) && point.length >= 2
        ? ([Number(point[0]) + dx, Number(point[1]) + dy] as [number, number])
        : point
    )

  if (geometry.type === "Polygon" || geometry.type === "MultiLineString") {
    return { ...geometry, coordinates: ringsOf(geometry).map(shift) }
  }
  return { ...geometry, coordinates: shift(ringsOf(geometry)[0] ?? []) }
}

/**
 * Where an element is this frame, in its own space's units.
 *
 * A `pos` tween moves a point. Degrees for a geographic element, percentages
 * of the frame for a canvas one - the same units the geometry was written
 * in, because the tween replaces the coordinate rather than offsetting the
 * pixels it became.
 */
function pointOf(
  coordinates: [number, number],
  tweened: Tweened
): [number, number] {
  const moved = tweened.pos
  return Array.isArray(moved) && moved.length === 2
    ? [Number(moved[0]), Number(moved[1])]
    : coordinates
}

/**
 * What every tweenable property is before a tween touches it.
 *
 * A track with no `from` means "from whatever this element already is", and
 * the evaluator SKIPS a property it has no base for rather than snapping to
 * the target - which is the right rule, and means an incomplete base here
 * silently disables the tween. `pos` and `radius` were missing from the first
 * version of this and both tweens did nothing at all while the colour and
 * weight ones worked, so: every property the renderer honours gets a base,
 * and `check-tween-applied.mts` reads each one back off the canvas.
 */
function baseOf(annotation: GeoStoryAnnotation, paint: Paint): Tweened {
  const base: Tweened = {
    color: paint.color,
    weight: paint.weight,
    fill_opacity: paint.fillOpacity,
    opacity: 1,
  }

  const geometry = coordsOf(annotation)
  if (geometry.type === "Point" && Array.isArray(geometry.coordinates)) {
    const [x, y] = geometry.coordinates as [number, number]
    base.pos = [Number(x), Number(y)]
  } else {
    // A line or a polygon has no single coordinate, so its base position is
    // the mean of the one it does have. Without this `base.pos` was
    // undefined for every shape, the evaluator correctly refused to move
    // from nothing, and a `pos` tween on a box did nothing at all - silently,
    // while the same tween on the box's label worked. Measured in the
    // document's own units, like every other base here, so the delta it
    // produces is in those units too.
    const middle = middleOf(geometry)
    if (middle) base.pos = middle
  }

  // Metres on the ground, or a percentage of the frame. The base is the
  // declared NUMBER rather than the pixels it becomes, so a tween is read in
  // the same units the document wrote - and a circle starting at nothing
  // still has somewhere to grow from.
  const declaredRadius = isCanvas(annotation)
    ? (annotation as { radius?: unknown }).radius
    : (annotation as { radius_m?: unknown }).radius_m
  base.radius = Number(declaredRadius) || 0

  // An untransformed element is at no rotation and life size. These are the
  // identities rather than absent, so a track with no `from` has somewhere
  // to start - `rotate: { to: 15 }` means "to fifteen degrees from level".
  base.rotate = 0
  base.scale = 1

  // Whatever `{value}` in a label currently reads, so a counter can start
  // from the number the document wrote rather than from zero.
  base.value = Number((annotation as { value?: unknown }).value) || 0

  return base
}

/**
 * The point an element turns and grows about.
 *
 * A point element pivots on itself, which is the only sensible reading. A
 * path pivots on the mean of its vertices rather than the centre of its
 * bounding box: the mean is what a hand reaches for when asked to spin a
 * shape, and a bounding box centre drifts away from the shape on anything
 * asymmetric - a long tail on one side swings the box while the shape's mass
 * stays put.
 *
 * An explicit `pivot: [x, y]` wins, in the element's own space units, for the
 * cases where neither is what the author meant.
 */
function pivotOf(
  annotation: GeoStoryAnnotation,
  geometry: { type?: string; coordinates?: unknown },
  tweened: Tweened,
  place: Project
): Point | null {
  const declared = (annotation as { pivot?: unknown }).pivot
  if (Array.isArray(declared) && declared.length === 2) {
    return place(Number(declared[0]), Number(declared[1]))
  }

  if (geometry.type === "Point" && Array.isArray(geometry.coordinates)) {
    const [lng, lat] = pointOf(geometry.coordinates as [number, number], tweened)
    return place(lng, lat)
  }

  const ring =
    geometry.type === "Polygon"
      ? ((geometry.coordinates as [number, number][][] | undefined)?.[0] ?? [])
      : geometry.type === "LineString"
        ? ((geometry.coordinates as [number, number][] | undefined) ?? [])
        : []
  if (!ring.length) return null

  let x = 0
  let y = 0
  for (const [lng, lat] of ring) {
    const at = place(lng, lat)
    x += at.x
    y += at.y
  }
  return { x: x / ring.length, y: y / ring.length }
}

/**
 * Turn and grow the element about its pivot, for the rest of this save().
 *
 * `rotate` is DEGREES. Radians are correct and nobody writes a storyboard in
 * them; the one place this renderer already asked an author for an angle -
 * a leader's direction - takes a compass word for the same reason.
 *
 * Returns whether anything was applied, so a caller can tell a transformed
 * element from an untouched one without re-reading the tween.
 */
function applyTransform(
  context: CanvasRenderingContext2D,
  pivot: Point | null,
  tweened: Tweened,
  /** An entrance's own scale, for `shrink`. Multiplied with the tween's. */
  arriving = 1
): boolean {
  const spin = typeof tweened.rotate === "number" ? tweened.rotate : 0
  const grow = (typeof tweened.scale === "number" ? tweened.scale : 1) * arriving
  if (!spin && grow === 1) return false
  if (!pivot) return false

  // Scaling through zero mirrors the element, and scaling AT zero collapses
  // the matrix so nothing can be drawn and nothing can be restored from it.
  // A non-positive scale means "gone", and gone is the caller's business.
  if (grow <= 0) return false

  context.translate(pivot.x, pivot.y)
  if (spin) context.rotate((spin * Math.PI) / 180)
  if (grow !== 1) context.scale(grow, grow)
  context.translate(-pivot.x, -pivot.y)
  return true
}

/**
 * Is this element scaled out of existence?
 *
 * By a tween, or by a `shrink` exit that has finished. Either way there is
 * nothing to draw and the canvas must not be handed a singular matrix.
 */
function collapsed(tweened: Tweened, arriving = 1): boolean {
  const grow = (typeof tweened.scale === "number" ? tweened.scale : 1) * arriving
  return grow <= 0
}

/* -- Counting numbers -------------------------------------------------- */

/** How many decimals a written number carries, for matching a counter to it. */
function decimalsOf(value: unknown): number {
  const text = String(value)
  const dot = text.indexOf(".")
  return dot < 0 ? 0 : Math.min(3, text.length - dot - 1)
}

/**
 * A number, grouped in threes.
 *
 * Deliberately not `toLocaleString`: that reads the host's locale, so the
 * same document would render "1,800" in one browser and "1.800" in another
 * and "1 800" in a third. A frame has to be reproducible - that is what makes
 * an export worth trusting - so the grouping is written out here.
 */
export function formatCount(value: number, decimals: number): string {
  const negative = value < 0
  const fixed = Math.abs(value).toFixed(decimals)
  const [whole, fraction] = fixed.split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  return `${negative ? "-" : ""}${grouped}${fraction ? `.${fraction}` : ""}`
}

const VALUE_SLOT = /\{value\}/g

/**
 * A label with `{value}` replaced by the counter's reading.
 *
 * The precision follows what the DOCUMENT wrote, not what the arithmetic
 * produced: a track running to `41` counts in whole numbers, and one running
 * to `1.5` counts to one decimal. Interpolating 0 to 41 and printing the raw
 * float would put "17.436666666666667 years" on the frame.
 *
 * A label with no slot is returned untouched, which is every label in the
 * twenty existing films.
 */
function countedLabel(
  label: string,
  annotation: GeoStoryAnnotation,
  tweened: Tweened
): string {
  if (!label.includes("{value}")) return label

  const reading = tweened.value
  if (typeof reading !== "number") {
    // The slot is there and nothing is counting. Show the declared value if
    // the document has one, so the frame reads as a number either way.
    const declared = (annotation as { value?: unknown }).value
    return label.replace(
      VALUE_SLOT,
      declared === undefined ? "" : formatCount(Number(declared) || 0, decimalsOf(declared))
    )
  }

  // Whichever endpoint the author wrote with the most decimals sets the
  // precision, so a counter does not lose a decimal place at one end.
  let decimals = 0
  const tracks = (annotation as { tween?: unknown }).tween
  if (Array.isArray(tracks)) {
    for (const raw of tracks) {
      const track = raw as { property?: unknown; from?: unknown; to?: unknown }
      if (track?.property !== "value") continue
      decimals = Math.max(decimals, decimalsOf(track.to))
      if (track.from !== undefined) decimals = Math.max(decimals, decimalsOf(track.from))
    }
  }

  return label.replace(VALUE_SLOT, formatCount(reading, decimals))
}

/* -- Leader lines ------------------------------------------------------ */

/**
 * A label on the end of a line, pointing at the thing it names.
 *
 * Not a new annotation kind, but an optional block on any annotation that
 * has a label - so a circle, a marker or a line can each have one, and the
 * format gains no kinds. The same shape `animate` took: a renderer that has
 * never heard of `leader` still draws the label, just beside the geometry
 * rather than on the end of a line.
 *
 * It is read straight off the document without the published type knowing
 * about it, which the format allows: annotations carry unknown fields
 * through the parser and back out of the serializer untouched.
 */
interface Leader {
  dx: number
  dy: number
  /** Fraction of the frame's shorter side. */
  length: number
  elbow: boolean
  arrow: boolean
}

const COMPASS: Record<string, [number, number]> = {
  north: [0, -1],
  north_east: [0.7071, -0.7071],
  east: [1, 0],
  south_east: [0.7071, 0.7071],
  south: [0, 1],
  south_west: [-0.7071, 0.7071],
  west: [-1, 0],
  north_west: [-0.7071, -0.7071],
}

function leaderOf(annotation: GeoStoryAnnotation): Leader | null {
  const raw = (annotation as unknown as { leader?: unknown }).leader
  if (!raw || typeof raw !== "object") return null

  const block = raw as {
    direction?: string
    length?: number
    elbow?: boolean
    arrow?: boolean
  }

  // Compass words rather than degrees: an author thinks "up and to the
  // right", and degrees raise "from north? clockwise?" every single time.
  const [dx, dy] = COMPASS[block.direction ?? "north_east"] ?? COMPASS.north_east

  return {
    dx,
    dy,
    // A fraction of the frame, because a leader is a graphic device and not
    // a geographic one. In metres it would become absurd when the camera
    // pulls back; in pixels it would be wrong at 4K against 720p.
    length: Math.max(0.02, Math.min(0.5, Number(block.length ?? 0.14))),
    elbow: block.elbow !== false,
    arrow: block.arrow !== false,
  }
}

/**
 * How loudly a label speaks.
 *
 * Every label used to be drawn at one size, which is right for a map - a
 * place name is a place name - and wrong for anything that argues. On a
 * frame with no map the labels ARE the content, and "fifteen packages"
 * reading exactly as loudly as "Chess" is why the first presentation
 * looked flat. Absent means `body`, so nothing already written changes.
 */
export function emphasisOf(
  annotation: { emphasis?: unknown },
  theme: Theme = DEFAULT_THEME
): number {
  const named = typeof annotation.emphasis === "string" ? annotation.emphasis : ""
  return theme.scale[named] ?? theme.scale.body ?? 1
}

/**
 * Which typeface a label takes.
 *
 * The same word as its size, so `emphasis: display` picks both the display
 * scale and the display font, and a theme that pairs a serif headline with a
 * sans body needs nothing said on the annotation at all.
 */
export function roleOf(annotation: { emphasis?: unknown }): string {
  return typeof annotation.emphasis === "string" && annotation.emphasis
    ? annotation.emphasis
    : "body"
}

/** Text with a dark halo, which stays readable over any basemap. */
function label(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  scale: number,
  align: CanvasTextAlign = "center",
  weight = 1,
  theme: Theme = DEFAULT_THEME,
  role = "body"
): { x: number; y: number; width: number; height: number } {
  const size = Math.round(15 * scale * weight)
  context.save()
  context.font = `600 ${size}px ${fontFor(theme, role)}`
  context.textAlign = align
  context.textBaseline = "middle"

  // A halo rather than a plate: a story can carry a dozen labels, and a dozen
  // filled boxes would cover more map than they explain.
  context.lineJoin = "round"
  context.lineWidth = Math.max(2, 3.5 * scale)
  context.strokeStyle = theme.halo
  context.strokeText(text, x, y)

  context.fillStyle = theme.label
  context.fillText(text, x, y)

  // Measured in the font that was just used, inside the same save/restore,
  // so the box describes the words on screen rather than an estimate of them.
  const width = context.measureText(text).width
  context.restore()

  // Baseline is middle and the align decides which side of x the text sits.
  const left = align === "center" ? x - width / 2 : align === "right" ? x - width : x
  return { x: left, y: y - size / 2, width, height: size }
}

/**
 * Where a label actually ended up, so a caller can reach it.
 *
 * The label pass used to return `void`. It computed an anchor, a leader with
 * its bend, a text position and a measured width — everything needed to know
 * what sits under a cursor — and then threw all of it away at the edge of the
 * canvas. Any editor built on top had to recompute the same geometry from the
 * outside and hope it still matched: the 0.62 bend, the 0.38 jog, the length
 * clamp, the font metrics, and the flip away from the frame edge. When those
 * drifted the labels would silently stop being grabbable, and nothing would
 * say so.
 *
 * So the pass reports what it drew. Returning a value where `void` was
 * returned breaks no existing caller, and it is the difference between an
 * editor that knows where the words are and one that guesses.
 *
 * All coordinates are canvas pixels in the frame that was passed in.
 */
export interface PlacedLabel {
  id: string
  /** As drawn, which during a typewriter reveal is shorter than the label. */
  text: string
  /** The thing being named: a monument, or a point along a line. */
  anchor: { x: number; y: number }
  /** The drawn text's bounding box. */
  box: { x: number; y: number; width: number; height: number }
  /**
   * The leader as DRAWN, after the flip away from the frame edge — so a
   * caller that wants to move it is reading the line on screen rather than
   * the direction the document asked for.
   */
  leader?: {
    from: { x: number; y: number }
    knee: { x: number; y: number }
    end: { x: number; y: number }
    /** The unit vector actually used, which may be flipped from the document's. */
    dx: number
    dy: number
    length: number
    elbow: boolean
    /** True when the frame edge turned it round. */
    flipped: boolean
  }
  /** 0 to 1. A label mid-fade is drawn but should not be grabbable. */
  alpha: number
}

/**
 * The leader line, and where its label goes.
 *
 * `from` is the edge of the thing being pointed at, not its centre, so the
 * line never crosses the shape it is labelling.
 */
function drawLeader(
  context: CanvasRenderingContext2D,
  leader: Leader,
  from: Point,
  paint: Paint,
  scale: number,
  frame: { width: number; height: number },
  text: string,
  theme: Theme = DEFAULT_THEME,
  weight = 1,
  role = "body"
): {
  x: number
  y: number
  align: CanvasTextAlign
  line: { from: Point; knee: Point; end: Point; dx: number; dy: number; flipped: boolean }
} {
  const run = Math.min(frame.width, frame.height) * leader.length
  const gap = 8 * scale
  const pad = 12 * scale

  context.save()
  // In the face and at the size the label will really be drawn, because
  // this width is what decides whether the callout flips away from an edge.
  // Measured in the default sans at body size, a Georgia display label came
  // out a third narrower than it renders and stayed pointing off the frame.
  context.font = `600 ${Math.round(15 * scale * weight)}px ${fontFor(theme, role)}`
  const textWidth = context.measureText(text).width
  context.restore()

  const reach = (dx: number, dy: number) => {
    const bendAt = leader.elbow ? 0.62 : 1
    const knee = { x: from.x + dx * run * bendAt, y: from.y + dy * run * bendAt }
    const end =
      leader.elbow && dx !== 0
        ? { x: knee.x + Math.sign(dx) * run * 0.38, y: knee.y }
        : knee
    return { knee, end }
  }

  // Turned away from whichever edge it would otherwise run off. The author
  // picks a direction against the map, but the framing changes with the
  // camera and the export size, so a callout aimed north-east from a subject
  // near the right edge puts its text outside the picture. A drafter would
  // flip it; so does this.
  let { dx, dy } = leader
  let placed = reach(dx, dy)

  const overflowsRight = placed.end.x + gap + textWidth > frame.width - pad
  const overflowsLeft = placed.end.x - gap - textWidth < pad
  if (dx > 0 && overflowsRight) dx = -dx
  else if (dx < 0 && overflowsLeft) dx = -dx

  placed = reach(dx, dy)
  if (dy < 0 && placed.end.y < pad) dy = -dy
  else if (dy > 0 && placed.end.y > frame.height - pad) dy = -dy

  const { knee, end } = reach(dx, dy)

  context.save()
  context.lineCap = "round"
  context.lineJoin = "round"

  const trace = () => {
    context.beginPath()
    context.moveTo(from.x, from.y)
    context.lineTo(knee.x, knee.y)
    if (end !== knee) context.lineTo(end.x, end.y)
    context.stroke()
  }

  // Cased like every other line we draw, so it survives a pale basemap.
  context.strokeStyle = "rgba(6, 12, 20, 0.7)"
  context.lineWidth = (paint.weight + 2.5) * scale
  trace()

  context.strokeStyle = paint.color
  context.lineWidth = paint.weight * scale
  trace()

  if (leader.arrow) {
    // Pointing back at the subject, which is the end that means something.
    const size = Math.max(4, 6 * scale)
    const angle = Math.atan2(-dy, -dx)
    context.save()
    context.translate(from.x, from.y)
    context.rotate(angle)
    context.beginPath()
    context.moveTo(0, 0)
    context.lineTo(-size * 1.7, size * 0.75)
    context.lineTo(-size * 1.7, -size * 0.75)
    context.closePath()
    context.fillStyle = paint.color
    context.fill()
    context.restore()
  }

  context.restore()

  const line = {
    from,
    knee,
    end,
    dx,
    dy,
    // The document asked for leader.dx/dy; these are what the frame allowed.
    flipped: dx !== leader.dx || dy !== leader.dy,
  }

  if (dx === 0) {
    return { x: end.x, y: end.y + (dy < 0 ? -gap : gap), align: "center", line }
  }
  return {
    x: end.x + (dx > 0 ? gap : -gap),
    y: end.y,
    align: dx > 0 ? "left" : "right",
    line,
  }
}

/**
 * Metres to pixels at this zoom and latitude.
 *
 * A circle in the format is given a real radius on the ground, so it has to
 * grow and shrink as the camera moves - 800 m is a ten minute walk whether
 * the map is showing a block or a continent. Web Mercator, which is what both
 * renderers use, so one formula serves both.
 */
function metresToPixels(metres: number, latitude: number, zoom: number): number {
  const perPixel =
    (156543.03392 * Math.cos((latitude * Math.PI) / 180)) / Math.pow(2, zoom)
  return perPixel > 0 ? metres / perPixel : 0
}

function coordsOf(annotation: GeoStoryAnnotation): {
  type?: string
  coordinates?: unknown
} {
  return (annotation.geometry ?? {}) as { type?: string; coordinates?: unknown }
}

/**
 * Every annotation on screen at `now` that is not animated.
 *
 * Animated ones are left to drawFlow, which draws the same geometry with
 * motion along it. Splitting on `animate` rather than on `kind` means an
 * author can add motion to a line without it being drawn twice.
 */
export function drawAnnotations(
  context: CanvasRenderingContext2D,
  annotations: GeoStoryAnnotation[],
  scenes: FlowScene[],
  now: number,
  /** Absent when the document has no camera - canvas annotations need none. */
  project: Project | null,
  scale: number,
  zoom: number,
  frame: { width: number; height: number },
  theme: Theme = DEFAULT_THEME
): void {
  const onCanvas = canvasProjector(frame)

  for (const annotation of annotations) {
    if (annotation.animate) continue
    // A text annotation is its label; there is no shape to draw under it.
    if (String(annotation.kind) === "text") continue

    const window_ = annotationWindow(annotation, scenes)
    if (!window_) continue
    if (now < window_.start || now > window_.end) continue

    // The same half-second fade the captions use, so nothing pops in -
    // unless the element says how it wants to arrive, which replaces it.
    const into = (now - window_.start) / 0.5
    const outOf = (window_.end - now) / 0.5
    const fade = Math.max(0, Math.min(1, into, outOf))
    const motion = entranceAt(annotation, window_, now, frame)
    let alpha = motion ? motion.alpha : fade
    if (alpha <= 0.01) continue

    const place = isCanvas(annotation) ? onCanvas : project
    if (!place) continue

    // A chart draws itself: bars growing from a baseline rather than a
    // shape with a label hung off it.
    const chart = chartOf(annotation, frame, place)
    if (chart) {
      context.save()
      context.globalAlpha = alpha
      if (motion && (motion.dx || motion.dy)) context.translate(motion.dx, motion.dy)
      drawChart(context, chart, motion ? motion.progress : 1, scale, theme)
      context.restore()
      continue
    }

    /**
     * What a tween has moved this frame.
     *
     * The base is the element's own declared style, so a track with no
     * `from` moves from what the document drew rather than from zero.
     * Empty for an element with no `tween`, which is every annotation in
     * the twenty existing films.
     */
    const declared = declaredPaint(annotation)
    const tweened = tweenedAt(annotation, window_, now, baseOf(annotation, declared))
    const paint = paintOf(annotation, tweened)

    // An `opacity` tween scales whatever the window fade and the entrance
    // already arrived at, rather than replacing it: a half-faded element
    // being tweened to a third should be a sixth, not a third.
    if (typeof tweened.opacity === "number") alpha *= tweened.opacity

    // And a scene that has narrowed attention quietens everything it did not
    // name. Multiplied for the same reason: focus is the scene's statement
    // about this moment, not an override of the element's own fade.
    alpha *= focusAt(annotation, scenes, now)
    if (alpha <= 0.001) {
      continue
    }
    const geometry = placedGeometry(coordsOf(annotation), tweened)
    const leader = leaderOf(annotation)

    // Where the leader starts, and where the label goes without one.
    let anchor: Point | null = null
    let edge = 0
    let fallback: { x: number; y: number; align: CanvasTextAlign } | null = null

    // Scaled to nothing is not on the frame. Drawing it would hand the
    // canvas a singular matrix.
    if (collapsed(tweened, motion?.scale ?? 1)) continue

    context.save()
    context.globalAlpha = alpha
    if (motion && (motion.dx || motion.dy)) context.translate(motion.dx, motion.dy)
    applyTransform(
      context,
      pivotOf(annotation, geometry, tweened, place),
      tweened,
      motion?.scale ?? 1
    )
    context.lineCap = "round"
    context.lineJoin = "round"

    if (String(annotation.kind) === "actor") {
      const resolved = actorOf(annotation, now, window_.start)
      const standing =
        geometry.type === "Point" && Array.isArray(geometry.coordinates)
          ? pointOf(geometry.coordinates as [number, number], tweened)
          : undefined
      const placed = resolved
        ? drawActor(context, annotation, resolved, place, frame, scale, standing)
        : null
      if (placed) {
        // The label hangs above the head rather than beside the feet, which
        // is where the anchor is - a name belongs with a face.
        anchor = { x: placed.x, y: placed.y - placed.pixels }
        edge = placed.pixels * 0.12
        fallback = {
          x: placed.x,
          y: placed.y - placed.pixels - 12 * scale,
          align: "center",
        }
      }
    } else if (annotation.kind === "circle" && geometry.type === "Point") {
      const [lng, lat] = pointOf(geometry.coordinates as [number, number], tweened)
      const centre = place(lng, lat)
      /**
       * Metres on the ground, or a percentage of a frame that has none.
       *
       * A `radius` tween is read in whichever of those units the element
       * declared, so the same track means the same thing on a map and on a
       * frame. Handing the tweened value to the existing unit functions is
       * what keeps that true, rather than scaling the pixels afterwards -
       * which would divide by zero on a circle growing from nothing.
       */
      const grown = typeof tweened.radius === "number" ? tweened.radius : undefined
      const radius = isCanvas(annotation)
        ? canvasRadius(
            grown === undefined ? annotation : { ...annotation, radius: grown },
            frame
          )
        : metresToPixels(
            grown === undefined ? Number(annotation.radius_m) || 0 : grown,
            lat,
            zoom
          )

      if (radius >= 1) {
        context.beginPath()
        context.arc(centre.x, centre.y, radius, 0, Math.PI * 2)
        context.fillStyle = paint.fill
        context.globalAlpha = alpha * paint.fillOpacity
        context.fill()

        context.globalAlpha = alpha
        context.strokeStyle = paint.color
        context.lineWidth = paint.weight * scale
        context.stroke()
      }

      anchor = centre
      edge = radius
      fallback = { x: centre.x, y: centre.y - radius - 14 * scale, align: "center" }
    } else if (annotation.kind === "marker" && geometry.type === "Point") {
      const [lng, lat] = pointOf(geometry.coordinates as [number, number], tweened)
      const at = place(lng, lat)
      const size = Math.max(4, 5.5 * scale)

      // A ringed dot: the ring is what keeps it visible on imagery that
      // happens to be the same colour as the marker.
      context.beginPath()
      context.arc(at.x, at.y, size + 2 * scale, 0, Math.PI * 2)
      context.fillStyle = "rgba(247, 250, 252, 0.95)"
      context.fill()

      context.beginPath()
      context.arc(at.x, at.y, size, 0, Math.PI * 2)
      context.fillStyle = paint.color
      context.fill()

      anchor = at
      edge = size + 3 * scale
      fallback = { x: at.x, y: at.y - size - 14 * scale, align: "center" }
    } else if (
      (annotation.kind === "line" || annotation.kind === "polygon") &&
      Array.isArray(geometry.coordinates)
    ) {
      const ring =
        annotation.kind === "polygon"
          ? ((geometry.coordinates as [number, number][][])[0] ?? [])
          : (geometry.coordinates as [number, number][])

      if (ring.length >= 2) {
        // Smoothed the same way the flow layer smooths, so a line does not
        // change shape the moment an author adds motion to it.
        const points: Point[] = smooth(
          ring.map(([lng, lat]) => place(lng, lat)),
          smoothingFor(annotation)
        )

        // `draw` strokes the path on over time. Absent, this is 1 and every
        // call below is the one it always was.
        const draw = drawOf(annotation)
        const drawn = draw ? drawnAt(draw, window_, now) : 1
        if (drawn <= 0) {
          // Not yet begun. A line that has not started drawing is not on the
          // frame at all - not a full line at zero opacity, which would still
          // claim its label's space and show through a glow.
          context.restore()
          continue
        }

        const closed = annotation.kind === "polygon"
        tracePath(context, points, drawn)

        // Only a finished polygon closes its outline. Part-way through, the
        // stroke stays open - `fill` closes the region implicitly without
        // adding that last segment to the stroke, which is the difference
        // between a shape being drawn and a shape that has snapped shut.
        if (closed && drawn >= 1) context.closePath()

        if (closed) {
          context.fillStyle = paint.fill
          context.globalAlpha = alpha * paint.fillOpacity * drawn
          context.fill()
          context.globalAlpha = alpha
        }

        // The dash goes on both the casing and the colour. Casing the gaps
        // of a dashed line in solid dark would draw the line back in, in a
        // slightly wider dark - which is a solid line with a dashed
        // highlight, not a dashed line.
        //
        // Only touched when there is one. Setting an empty dash on every
        // line would draw every existing film exactly as before and still
        // change what each one *records*, which is the tripwire that proves
        // the upgrade additive - and it is not worth spending to say
        // nothing. The dash needs no reset either: every annotation draws
        // inside a save/restore pair, and both this canvas and a real one
        // carry the dash list in that saved state.
        const dash = dashOf(annotation, scale)
        if (dash.length) context.setLineDash(dash)

        // Dark casing then colour, matching the animated lines so static and
        // animated annotations read as one family.
        context.strokeStyle = "#06121c"
        context.globalAlpha = alpha * 0.35
        context.lineWidth = (paint.weight + 2.5) * scale
        context.stroke()

        context.globalAlpha = alpha
        context.strokeStyle = paint.color
        context.lineWidth = paint.weight * scale
        context.stroke()

        // Heads last, so they sit over the stroke rather than under it, and
        // only on an open path - an arrowhead on a closed polygon points at
        // nothing.
        const arrow = closed ? null : arrowOf(annotation)
        if (arrow) {
          const solid = dash.length > 0
          if (arrow.end) {
            drawArrowhead(context, points, drawn, false, paint.color, paint.weight, scale, solid)
          }
          // A start head waits for the line to arrive somewhere. Drawing it
          // at once would plant an arrow in empty space.
          if (arrow.start && drawn >= 1) {
            drawArrowhead(context, points, drawn, true, paint.color, paint.weight, scale, solid)
          }
        }

        const middle = points[Math.floor(points.length / 2)]
        anchor = middle
        edge = paint.weight * scale
        fallback = { x: middle.x, y: middle.y - 12 * scale, align: "center" }
      }
    }

    context.restore()
  }
}

/**
 * The labels, over everything.
 *
 * A separate pass for two reasons. Animated annotations are skipped by the
 * drawing above - drawFlow handles their geometry - and drawFlow has never
 * drawn a label, so until now an annotation silently lost its name the
 * moment an author gave it motion. Four ocean currents and two rivers were
 * all unlabelled on the map for exactly that reason.
 *
 * And words belong on top. Drawn in the same pass as the geometry, a label
 * ends up underneath whichever line is rendered after it.
 */
export function drawAnnotationLabels(
  context: CanvasRenderingContext2D,
  annotations: GeoStoryAnnotation[],
  scenes: FlowScene[],
  now: number,
  /** Absent when the document has no camera - canvas annotations need none. */
  project: Project | null,
  scale: number,
  zoom: number,
  frame: { width: number; height: number },
  theme: Theme = DEFAULT_THEME
): PlacedLabel[] {
  const onCanvas = canvasProjector(frame)
  const placed: PlacedLabel[] = []

  for (const annotation of annotations) {
    if (!annotation.label) continue
    // A chart labels itself, below each bar.
    if (String(annotation.kind) === "chart") continue

    const window_ = annotationWindow(annotation, scenes)
    if (!window_) continue
    if (now < window_.start || now > window_.end) continue

    const into = (now - window_.start) / 0.5
    const outOf = (window_.end - now) / 0.5
    const fade = Math.max(0, Math.min(1, into, outOf))
    const motion = entranceAt(annotation, window_, now, frame)
    let alpha = motion ? motion.alpha : fade
    if (alpha <= 0.01) continue

    const place = isCanvas(annotation) ? onCanvas : project
    if (!place) continue

    // A label must not arrive before the shape it names. `drawAnnotations`
    // skips a line whose stroke-on has not begun, and this pass has to agree
    // or the words hang in the air with nothing under them - the one failure
    // mode of a two-pass renderer where the passes disagree about a window.
    const drawing = drawOf(annotation)
    if (drawing && drawnAt(drawing, window_, now) <= 0) continue

    /**
     * What a tween has moved this frame.
     *
     * The base is the element's own declared style, so a track with no
     * `from` moves from what the document drew rather than from zero.
     * Empty for an element with no `tween`, which is every annotation in
     * the twenty existing films.
     *
     * Read BEFORE the label is built, because a `value` tween changes what
     * the words say and the typewriter then has to reveal the substituted
     * text rather than the template - otherwise a counter types out the
     * literal "{value}" and arrives at the number only on the last frame.
     */
    const declared = declaredPaint(annotation)
    const tweened = tweenedAt(annotation, window_, now, baseOf(annotation, declared))
    const paint = paintOf(annotation, tweened)

    // Scaled to nothing: no shape, and so no label either.
    if (collapsed(tweened, motion?.scale ?? 1)) continue

    // A typewriter shortens the words rather than dimming them.
    const worded = countedLabel(String(annotation.label), annotation, tweened)
    const text = motion ? revealText(worded, motion.reveal) : worded
    if (!text) continue

    // An `opacity` tween scales whatever the window fade and the entrance
    // already arrived at, rather than replacing it: a half-faded element
    // being tweened to a third should be a sixth, not a third.
    if (typeof tweened.opacity === "number") alpha *= tweened.opacity

    // And a scene that has narrowed attention quietens everything it did not
    // name. Multiplied for the same reason: focus is the scene's statement
    // about this moment, not an override of the element's own fade.
    alpha *= focusAt(annotation, scenes, now)
    if (alpha <= 0.001) {
      continue
    }
    const geometry = placedGeometry(coordsOf(annotation), tweened)
    const leader = leaderOf(annotation)

    let anchor: Point | null = null
    let edge = 0
    let fallback: { x: number; y: number; align: CanvasTextAlign } | null = null

    if (String(annotation.kind) === "actor" && geometry.type === "Point") {
      const [lng, lat] = pointOf(geometry.coordinates as [number, number], tweened)
      const feet = place(lng, lat)
      const height =
        (Number((annotation as { height?: unknown }).height) || 30) / 100
      const pixels = height * Math.min(frame.width, frame.height)
      anchor = { x: feet.x, y: feet.y - pixels }
      edge = pixels * 0.12
      fallback = { x: feet.x, y: feet.y - pixels - 14 * scale, align: "center" }
    } else if (geometry.type === "Point") {
      const [lng, lat] = pointOf(geometry.coordinates as [number, number], tweened)
      const at = place(lng, lat)
      anchor = at

      if (String(annotation.kind) === "text") {
        edge = 0
      } else if (annotation.kind === "circle") {
        edge = isCanvas(annotation)
          ? canvasRadius(annotation, frame)
          : metresToPixels(Number(annotation.radius_m) || 0, lat, zoom)
      } else {
        edge = Math.max(4, 5.5 * scale) + 3 * scale
      }
      fallback =
        String(annotation.kind) === "text"
          ? { x: at.x, y: at.y, align: "center" as CanvasTextAlign }
          : { x: at.x, y: at.y - edge - 14 * scale, align: "center" as CanvasTextAlign }
    } else if (Array.isArray(geometry.coordinates)) {
      const ring =
        annotation.kind === "polygon"
          ? ((geometry.coordinates as [number, number][][])[0] ?? [])
          : (geometry.coordinates as [number, number][])
      if (ring.length < 2) continue

      const points = smooth(
          ring.map(([lng, lat]) => place(lng, lat)),
          smoothingFor(annotation)
        )
      // Two thirds along rather than the midpoint: on a long river the
      // middle is often the busiest part of the frame, and the label reads
      // better where the line has room beside it.
      const at = points[Math.floor(points.length * 0.66)] ?? points[0]
      anchor = at
      edge = paint.weight * scale
      fallback = { x: at.x, y: at.y - 14 * scale, align: "center" }
    }

    if (!anchor || !fallback) continue

    /**
     * A label follows a transformed shape without turning over with it.
     *
     * The anchor and the fallback are moved through the same rotation and
     * scale the shape got, so the words stay attached to the thing they name.
     * The TEXT itself is not rotated: upside-down words on a shape that has
     * swung past 90 degrees are unreadable, and a label exists to be read.
     * That is why this is arithmetic on two points rather than a canvas
     * transform around the drawing - a transform would take the glyphs too.
     */
    const turned = pivotOf(annotation, geometry, tweened, place)
    if (turned) {
      const spin = typeof tweened.rotate === "number" ? tweened.rotate : 0
      const grow =
        (typeof tweened.scale === "number" ? tweened.scale : 1) * (motion?.scale ?? 1)
      if (spin || grow !== 1) {
        const radians = (spin * Math.PI) / 180
        const cos = Math.cos(radians)
        const sin = Math.sin(radians)
        const move = (p: Point): Point => {
          const dx = (p.x - turned.x) * grow
          const dy = (p.y - turned.y) * grow
          return {
            x: turned.x + dx * cos - dy * sin,
            y: turned.y + dx * sin + dy * cos,
          }
        }
        anchor = move(anchor)
        fallback = { ...move({ x: fallback.x, y: fallback.y }), align: fallback.align }
        edge *= grow
      }
    }

    const weight = emphasisOf(annotation as { emphasis?: unknown }, theme)
    const role = roleOf(annotation as { emphasis?: unknown })

    context.save()
    context.globalAlpha = alpha
    if (motion && (motion.dx || motion.dy)) context.translate(motion.dx, motion.dy)

    if (leader) {
      const from = {
        x: anchor.x + leader.dx * edge,
        y: anchor.y + leader.dy * edge,
      }
      const at = drawLeader(context, leader, from, paint, scale, frame, text, theme, weight, role)
      const box = label(context, text, at.x, at.y, scale, at.align, weight, theme, role)
      placed.push({
        id: String(annotation.id ?? ""),
        text,
        anchor: { x: anchor.x, y: anchor.y },
        box,
        leader: { ...at.line, length: leader.length, elbow: leader.elbow },
        alpha,
      })
    } else {
      const box = label(
        context,
        text,
        fallback.x,
        fallback.y,
        scale,
        fallback.align,
        weight,
        theme,
        role
      )
      placed.push({
        id: String(annotation.id ?? ""),
        text,
        anchor: { x: anchor.x, y: anchor.y },
        box,
        alpha,
      })
    }

    context.restore()
  }

  return placed
}
