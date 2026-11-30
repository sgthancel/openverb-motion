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
import { annotationWindow, smooth, measure, pointAt, type Point } from "./flow"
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
  }

  // Metres on the ground, or a percentage of the frame. The base is the
  // declared NUMBER rather than the pixels it becomes, so a tween is read in
  // the same units the document wrote - and a circle starting at nothing
  // still has somewhere to grow from.
  const declaredRadius = isCanvas(annotation)
    ? (annotation as { radius?: unknown }).radius
    : (annotation as { radius_m?: unknown }).radius_m
  base.radius = Number(declaredRadius) || 0

  return base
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
    if (alpha <= 0.001) {
      continue
    }
    const geometry = coordsOf(annotation)
    const leader = leaderOf(annotation)

    // Where the leader starts, and where the label goes without one.
    let anchor: Point | null = null
    let edge = 0
    let fallback: { x: number; y: number; align: CanvasTextAlign } | null = null

    context.save()
    context.globalAlpha = alpha
    if (motion && (motion.dx || motion.dy)) context.translate(motion.dx, motion.dy)
    context.lineCap = "round"
    context.lineJoin = "round"

    if (annotation.kind === "circle" && geometry.type === "Point") {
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

    // A typewriter shortens the words rather than dimming them.
    const text = motion
      ? revealText(String(annotation.label), motion.reveal)
      : String(annotation.label)
    if (!text) continue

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
     */
    const declared = declaredPaint(annotation)
    const tweened = tweenedAt(annotation, window_, now, baseOf(annotation, declared))
    const paint = paintOf(annotation, tweened)

    // An `opacity` tween scales whatever the window fade and the entrance
    // already arrived at, rather than replacing it: a half-faded element
    // being tweened to a third should be a sixth, not a third.
    if (typeof tweened.opacity === "number") alpha *= tweened.opacity
    if (alpha <= 0.001) {
      continue
    }
    const geometry = coordsOf(annotation)
    const leader = leaderOf(annotation)

    let anchor: Point | null = null
    let edge = 0
    let fallback: { x: number; y: number; align: CanvasTextAlign } | null = null

    if (geometry.type === "Point") {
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
