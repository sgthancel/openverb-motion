/**
 * Putting a figure on the canvas.
 *
 * `actor.ts` decides what a pose looks like, in the figure's own space. This
 * puts it somewhere, at a size, through the SAME injected `place(x, y)` that
 * every other annotation is drawn through.
 *
 * THAT LAST PART IS THE WHOLE POINT. The brief for this film was explicit
 * about a failure that has happened before: a feature appears in the player
 * and is missing from the exported video, because the player drew it with
 * DOM elements the exporter never sees. Nothing here can drift that way,
 * because there is no second implementation to drift from - the player and
 * the exporter both call `renderFrame`, `renderFrame` calls this, and this
 * only ever asks `place()` where a point goes. A figure that appears on one
 * appears on the other or neither.
 */

import type { GeoStoryAnnotation } from "@openverb/geostory"
import {
  DEFAULT_PALETTE,
  EXPRESSIONS,
  POSES,
  figureFor,
  walkPhase,
  type Expression,
  type Facing,
  type Figure,
  type FigurePoint,
  type Palette,
  type Pose,
} from "./actor"
import type { Project } from "./draw-flow"

/** One moment in an actor's own timeline. */
export interface PoseStep {
  /** Seconds after the actor appears, like `enter.delay` and `tween.at`. */
  at: number
  pose?: Pose
  facing?: Facing
  expression?: Expression
}

export interface ActorSpec {
  pose: Pose
  facing: Facing
  expression: Expression
  /** Height as a fraction of the frame's shorter side, or degrees on a map. */
  height: number
  palette: Palette
}

const isPose = (v: unknown): v is Pose => POSES.includes(v as Pose)
const isExpression = (v: unknown): v is Expression =>
  EXPRESSIONS.includes(v as Expression)
const isFacing = (v: unknown): v is Facing =>
  v === "front" || v === "left" || v === "right"

/** The steps an actor declares, in time order. */
export function poseStepsOf(annotation: unknown): PoseStep[] {
  const raw = (annotation as { poses?: unknown } | null)?.poses
  if (!Array.isArray(raw)) return []

  const steps: PoseStep[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue
    const block = entry as Record<string, unknown>
    steps.push({
      at: Math.max(0, Number(block.at) || 0),
      pose: isPose(block.pose) ? block.pose : undefined,
      facing: isFacing(block.facing) ? block.facing : undefined,
      expression: isExpression(block.expression) ? block.expression : undefined,
    })
  }
  return steps.sort((a, b) => a.at - b.at)
}

/**
 * What the actor is doing at `elapsed` seconds into its window.
 *
 * Each step CARRIES FORWARD what it does not change, so an author can turn a
 * figure without restating its pose, and change its pose without restating
 * which way it faces. Restating everything at every beat is how a character
 * ends up facing the wrong way in one shot of a long film.
 */
export function actorAt(annotation: unknown, elapsed: number): ActorSpec {
  const loose = (annotation ?? {}) as Record<string, unknown>
  const declared = loose.palette as Partial<Palette> | undefined

  const spec: ActorSpec = {
    pose: isPose(loose.pose) ? loose.pose : "stand",
    facing: isFacing(loose.facing) ? loose.facing : "front",
    expression: isExpression(loose.expression) ? loose.expression : "neutral",
    height: Number(loose.height) || 30,
    palette: { ...DEFAULT_PALETTE, ...(declared ?? {}) },
  }

  for (const step of poseStepsOf(annotation)) {
    if (step.at > elapsed) break
    if (step.pose) spec.pose = step.pose
    if (step.facing) spec.facing = step.facing
    if (step.expression) spec.expression = step.expression
  }
  return spec
}

/* ── drawing ──────────────────────────────────────────────────────────── */

/**
 * Where the figure's own space lands on the canvas.
 *
 * The anchor is the figure's FEET, not its centre: a person standing on a
 * floor stays on the floor when they are scaled, and a person whose centre is
 * pinned floats as they grow. Everything in a frame with a ground line
 * depends on that.
 */
function placer(
  base: { x: number; y: number },
  pixels: number
): (p: FigurePoint) => { x: number; y: number } {
  return (p) => ({ x: base.x + p.x * pixels, y: base.y - (1 - p.y) * pixels })
}

function polyline(
  context: CanvasRenderingContext2D,
  points: FigurePoint[],
  map: (p: FigurePoint) => { x: number; y: number }
): void {
  if (points.length < 2) return
  const first = map(points[0])
  context.beginPath()
  context.moveTo(first.x, first.y)
  for (let i = 1; i < points.length; i++) {
    const next = map(points[i])
    context.lineTo(next.x, next.y)
  }
}

/** One figure, drawn where the caller says, at the size the caller says. */
/**
 * A shade of a colour, for depth.
 *
 * Arms drawn in the torso's own colour disappear into it - the first pose
 * sheet had a figure with no visible arms at all, standing. A sleeve a step
 * darker separates the limb from the chest without needing an outline.
 */
function shade(colour: string, by: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(colour.trim())
  if (!hex) return colour
  const n = parseInt(hex[1], 16)
  const mix = (c: number) => Math.max(0, Math.min(255, Math.round(c * by)))
  return `rgb(${mix((n >> 16) & 255)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`
}

export function drawFigure(
  context: CanvasRenderingContext2D,
  figure: Figure,
  palette: Palette,
  base: { x: number; y: number },
  pixels: number,
  scale: number
): void {
  const map = placer(base, pixels)
  const stroke = Math.max(1.2, pixels * 0.022)

  context.lineCap = "round"
  context.lineJoin = "round"

  // A seat is furniture: it belongs behind the person sitting on it, and it
  // is stroked rather than filled so the figure sits ON it rather than in it.
  if (figure.seat) {
    polyline(context, figure.seat, map)
    context.strokeStyle = "rgba(146, 164, 178, 0.7)"
    context.lineWidth = stroke * 1.5
    context.stroke()
  }

  // The far limbs first, so the near ones overlap them and the figure reads
  // as having a front and a back rather than being flat.
  context.strokeStyle = shade(palette.legs, 0.72)
  context.lineWidth = stroke * 1.9
  polyline(context, figure.legs[0], map)
  context.stroke()
  context.strokeStyle = shade(palette.top, 0.72)
  context.lineWidth = stroke * 1.6
  polyline(context, figure.arms[0], map)
  context.stroke()

  // Torso.
  polyline(context, [...figure.torso, figure.torso[0]], map)
  context.fillStyle = palette.top
  context.fill()

  // Near limbs.
  context.strokeStyle = palette.legs
  context.lineWidth = stroke * 1.9
  polyline(context, figure.legs[1], map)
  context.stroke()

  context.strokeStyle = palette.shoe
  context.lineWidth = stroke * 1.6
  for (const foot of figure.feet) {
    polyline(context, foot, map)
    context.stroke()
  }

  context.strokeStyle = shade(palette.top, 0.86)
  context.lineWidth = stroke * 1.6
  polyline(context, figure.arms[1], map)
  context.stroke()

  // Hands, so an arm ends in something rather than stopping.
  context.fillStyle = palette.skin
  for (const arm of figure.arms) {
    const hand = map(arm[arm.length - 1])
    context.beginPath()
    context.arc(hand.x, hand.y, stroke * 0.95, 0, Math.PI * 2)
    context.fill()
  }

  // Head. In profile that is the traced edge - brow, nose, lip, chin -
  // rather than the circle a front view uses, because the edge is what makes
  // a face read as a face from the side.
  const head = map(figure.head.centre)
  if (figure.profile) {
    polyline(context, [...figure.profile, figure.profile[0]], map)
    context.fillStyle = palette.skin
    context.fill()
  } else {
    context.beginPath()
    context.arc(head.x, head.y, figure.head.r * pixels, 0, Math.PI * 2)
    context.fillStyle = palette.skin
    context.fill()
  }

  polyline(context, [...figure.hair, figure.hair[0]], map)
  context.fillStyle = palette.hair
  context.fill()

  // Features are omitted below the size where they would be noise rather
  // than expression - a smudge where a face should be reads as a mistake.
  if (figure.head.r * pixels >= 5) {
    context.fillStyle = "#17202A"
    for (const eye of figure.eyes) {
      const spot = map(eye)
      context.beginPath()
      context.arc(spot.x, spot.y, Math.max(0.9, figure.head.r * pixels * 0.13), 0, Math.PI * 2)
      context.fill()
    }
    context.strokeStyle = "#17202A"
    context.lineWidth = Math.max(0.9, stroke * 0.42)
    polyline(context, figure.mouth, map)
    context.stroke()

    // An ear on the away side: a small thing that stops a profile reading as
    // a face that has simply lost an eye.
    if (figure.ear) {
      const ear = map(figure.ear)
      context.strokeStyle = shade(palette.skin, 0.72)
      context.lineWidth = Math.max(0.9, stroke * 0.5)
      context.beginPath()
      context.arc(ear.x, ear.y, figure.head.r * pixels * 0.13, 0, Math.PI * 2)
      context.stroke()
    }
  }

  void scale
}

/** Pulls an actor out of an annotation, or null when it is not one. */
export function actorOf(
  annotation: GeoStoryAnnotation,
  now: number,
  windowStart: number
): { spec: ActorSpec; figure: Figure } | null {
  if (String(annotation.kind) !== "actor") return null

  const elapsed = now - windowStart
  const spec = actorAt(annotation, elapsed)
  const figure = figureFor({
    pose: spec.pose,
    facing: spec.facing,
    expression: spec.expression,
    // A walk is driven by the clock rather than authored footfall by
    // footfall, so a document never states the phase of a stride.
    phase: walkPhase(Math.max(0, elapsed)),
  })
  return { spec, figure }
}

/**
 * Draw an actor annotation.
 *
 * `place` is whatever the caller's space uses - the canvas projector for a
 * frame, the geographic one for a map - so an actor can stand on a street in
 * a GeoStory as readily as on a flat frame.
 */
export function drawActor(
  context: CanvasRenderingContext2D,
  annotation: GeoStoryAnnotation,
  resolved: { spec: ActorSpec; figure: Figure },
  place: Project,
  frame: { width: number; height: number },
  scale: number,
  /**
   * Where the actor stands this frame, already tweened.
   *
   * Passed in rather than read off the geometry, because a `pos` tween moves
   * the coordinate and the geometry still says where the author first put
   * him. Reading the geometry directly is exactly the bug this parameter
   * exists to prevent: it left Eli standing in the office doorway for a
   * whole scene while the document said he had walked to the car.
   */
  at?: [number, number]
): { x: number; y: number; pixels: number } | null {
  const geometry = annotation.geometry as
    | { type?: string; coordinates?: unknown }
    | undefined
  if (!at && (geometry?.type !== "Point" || !Array.isArray(geometry.coordinates))) {
    return null
  }

  const [x, y] = at ?? (geometry!.coordinates as [number, number])
  const base = place(Number(x), Number(y))

  // Height is a percentage of the frame's shorter side, the same unit a
  // canvas circle's radius uses, so a figure and a circle written with the
  // same number come out the same size.
  const pixels = (resolved.spec.height / 100) * Math.min(frame.width, frame.height)
  if (pixels < 2) return null

  drawFigure(context, resolved.figure, resolved.spec.palette, base, pixels, scale)
  return { x: base.x, y: base.y, pixels }
}
