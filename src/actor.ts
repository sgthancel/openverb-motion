/**
 * People, built from shapes.
 *
 * WHY THIS IS GEOMETRY AND NOT ART. A film needs a person who can slump out
 * of an office, sit at a laptop, reach for an ignition key and lean forward
 * to make a joke. Those are the same body in different arrangements, and the
 * thing that makes them read as one person is that the proportions never
 * change. An illustration per pose cannot guarantee that; a figure computed
 * from one set of proportions can, and it costs no assets to ship.
 *
 * So this file is pure: a pose name goes in and a list of shapes comes out,
 * in the figure's OWN space - origin at the top of the head, (0,0) to (0,1)
 * from crown to heel, x measured in the same units either side of the spine.
 * Nothing here knows about canvases, projections, degrees or percentages.
 * `draw-actor.ts` places it; this decides what "sitting" looks like.
 *
 * THE PROPORTIONS ARE THE CHARACTER. Everything is a fraction of height, so
 * one figure at 0.3 of the frame and the same figure at 0.5 are the same
 * person seen from different distances rather than two different people. A
 * pose moves joints; it never changes a limb's length. That constraint is
 * what keeps a walk from looking like a different actor every stride, and it
 * is checked rather than hoped for.
 *
 * DELIBERATELY NOT A SKELETON. There is no inverse kinematics, no rig, no
 * blending. A pose states where the joints are and the renderer draws lines
 * between them. It is enough for a five-minute film about a man who is late,
 * and it stays small enough to read in one sitting.
 */

export interface FigurePoint {
  x: number
  y: number
}

/** Which way a figure is turned. `front` faces the viewer. */
export type Facing = "front" | "left" | "right"

/** The arrangements this film needs. */
export const POSES = [
  "stand",
  "slump",
  "walk",
  "sit",
  "drive",
  "reach",
  "lean",
  "turn",
] as const

export type Pose = (typeof POSES)[number]

export const EXPRESSIONS = ["neutral", "tired", "happy", "thinking"] as const
export type Expression = (typeof EXPRESSIONS)[number]

export interface Palette {
  skin: string
  hair: string
  top: string
  legs: string
  shoe: string
}

export const DEFAULT_PALETTE: Palette = {
  skin: "#C98A5E",
  hair: "#241A14",
  top: "#D9A05B",
  legs: "#2E3F52",
  shoe: "#1A232E",
}

/* ── proportions ──────────────────────────────────────────────────────── */

/**
 * One body, as fractions of total height.
 *
 * Stylised rather than anatomical: the head is larger than life and the
 * limbs are simple, which is what lets a figure read at a tenth of the frame
 * without any facial detail surviving the scale.
 */
const P = {
  headR: 0.085,
  headY: 0.095,
  neckY: 0.185,
  shoulderY: 0.225,
  shoulderX: 0.105,
  hipY: 0.545,
  hipX: 0.055,
  /**
   * Arms reach mid-thigh and legs reach the floor.
   *
   * These were 0.17 and 0.23, which put a standing figure's feet at 0.775 of
   * its own height - so every person in the film hovered a quarter of their
   * body above the ground. It read as walking in the sky, and it was not a
   * placement bug: the legs were simply too short to arrive.
   */
  armLength: 0.385,
  legLength: 0.455,
  torsoWidth: 0.115,
  footLength: 0.07,
} as const

const at = (x: number, y: number): FigurePoint => ({ x, y })

/** A limb from a joint, by angle in degrees where 90 is straight down. */
function limb(from: FigurePoint, angles: number[], lengths: number[]): FigurePoint[] {
  const points: FigurePoint[] = [from]
  let current: FigurePoint = from
  for (let i = 0; i < angles.length; i++) {
    const radians = (angles[i] * Math.PI) / 180
    current = {
      x: current.x + Math.cos(radians) * lengths[i],
      y: current.y + Math.sin(radians) * lengths[i],
    }
    points.push(current)
  }
  return points
}

/* ── the figure ───────────────────────────────────────────────────────── */

export interface Figure {
  /** Head circle, in figure space. */
  head: { centre: FigurePoint; r: number }
  /** The hair cap, as a polygon over the skull. */
  hair: FigurePoint[]
  /** Torso outline. */
  torso: FigurePoint[]
  /** Shoulder - elbow - hand, twice. The far arm is drawn first. */
  arms: FigurePoint[][]
  /** Hip - knee - ankle, twice. */
  legs: FigurePoint[][]
  /** Ankle - toe, twice. */
  feet: FigurePoint[][]
  /**
   * The skull in profile: the head outline with a nose and chin on it.
   *
   * A side view used to be the same circle as the front with one eye on it,
   * which reads as a cyclops rather than a person seen from the side. A face
   * in profile is recognised by its EDGE - brow, nose, lip, chin - so that
   * edge is what gets drawn. Absent for a front view, where a circle is right.
   */
  profile?: FigurePoint[]
  /** A small mark for the ear, on the away side. Absent face-on. */
  ear?: FigurePoint
  /** Eye centres, empty when the face is turned away. */
  eyes: FigurePoint[]
  /** Mouth, as a short polyline. */
  mouth: FigurePoint[]
  /** A seat under a sitting figure, when the pose implies one. */
  seat?: FigurePoint[]
}

export interface PoseSpec {
  pose: Pose
  facing: Facing
  expression: Expression
  /** 0..1 through a cyclic pose. Only `walk` uses it. */
  phase: number
}

/** Degrees for each pose, read as [upper, lower] from the joint. */
const ARMS: Record<Pose, { near: number[]; far: number[] }> = {
  //            shoulder->elbow, elbow->hand
  stand: { near: [78, 85], far: [102, 95] },
  slump: { near: [84, 88], far: [96, 92] },
  walk: { near: [60, 70], far: [120, 110] },
  sit: { near: [55, 10], far: [125, 170] },
  drive: { near: [35, 5], far: [145, 175] },
  reach: { near: [20, 0], far: [100, 95] },
  lean: { near: [45, 20], far: [120, 100] },
  turn: { near: [70, 80], far: [110, 100] },
}

const LEGS: Record<Pose, { near: number[]; far: number[] }> = {
  stand: { near: [84, 88], far: [96, 92] },
  slump: { near: [86, 90], far: [94, 90] },
  walk: { near: [60, 95], far: [115, 80] },
  sit: { near: [5, 88], far: [8, 92] },
  drive: { near: [12, 80], far: [16, 84] },
  reach: { near: [84, 88], far: [96, 92] },
  lean: { near: [10, 85], far: [14, 89] },
  turn: { near: [84, 88], far: [96, 92] },
}

/** How far the whole upper body tips forward, in degrees. */
const TIP: Record<Pose, number> = {
  stand: 0,
  slump: 7,
  walk: 3,
  sit: 4,
  drive: 6,
  reach: 10,
  lean: 18,
  turn: 2,
}

/** How far the head drops, as a fraction of head radius. */
const HEAD_DROP: Record<Pose, number> = {
  stand: 0,
  slump: 0.5,
  walk: 0,
  sit: 0.15,
  drive: 0,
  reach: 0.1,
  lean: 0.3,
  turn: 0,
}

/** Rotate a point about a pivot, degrees. */
function turnAbout(point: FigurePoint, pivot: FigurePoint, degrees: number): FigurePoint {
  if (!degrees) return point
  const r = (degrees * Math.PI) / 180
  const dx = point.x - pivot.x
  const dy = point.y - pivot.y
  return {
    x: pivot.x + dx * Math.cos(r) - dy * Math.sin(r),
    y: pivot.y + dx * Math.sin(r) + dy * Math.cos(r),
  }
}

/** A swing, -1..1, for a cyclic pose. */
const swing = (phase: number) => Math.sin(phase * Math.PI * 2)

/**
 * The whole figure for one pose.
 *
 * Built front-on and then narrowed for a side view, rather than drawn twice.
 * A side figure is the same joints with the shoulders and hips brought
 * together - which is why a profile still has the same arm length as the
 * front view, and so still reads as the same person.
 */
export function figureFor(spec: PoseSpec): Figure {
  const pose = POSES.includes(spec.pose) ? spec.pose : "stand"
  const side = spec.facing === "left" || spec.facing === "right"
  const sign = spec.facing === "left" ? -1 : 1

  // A profile is the same body with its width taken in.
  const narrow = side ? 0.45 : 1
  const shoulderX = P.shoulderX * narrow
  const hipX = P.hipX * narrow
  const torsoW = P.torsoWidth * narrow

  const tip = TIP[pose] * (side ? sign : 1)
  const hipCentre = at(0, P.hipY)

  // Arms and legs, as angle pairs, with a walk's swing laid over them.
  const armAngles = { ...ARMS[pose] }
  const legAngles = { ...LEGS[pose] }
  if (pose === "walk") {
    const s = swing(spec.phase) * 22
    armAngles.near = [ARMS.walk.near[0] + s, ARMS.walk.near[1] + s * 0.4]
    armAngles.far = [ARMS.walk.far[0] - s, ARMS.walk.far[1] - s * 0.4]
    legAngles.near = [LEGS.walk.near[0] - s, LEGS.walk.near[1] + Math.abs(s) * 0.3]
    legAngles.far = [LEGS.walk.far[0] + s, LEGS.walk.far[1] - Math.abs(s) * 0.3]
  }

  /** In profile every angle is measured from the direction being faced. */
  const aim = (angles: number[]) =>
    side ? angles.map((a) => 90 + (a - 90) * sign) : angles

  const shoulderNear = at(shoulderX * (side ? sign * 0.3 : 1), P.shoulderY)
  const shoulderFar = at(side ? -shoulderX * sign * 0.3 : -shoulderX, P.shoulderY)
  const hipNear = at(hipX * (side ? sign * 0.3 : 1), P.hipY)
  const hipFar = at(side ? -hipX * sign * 0.3 : -hipX, P.hipY)

  const armLengths = [P.armLength * 0.55, P.armLength * 0.45]
  const legLengths = [P.legLength * 0.55, P.legLength * 0.45]

  const arms = [
    limb(shoulderFar, aim(armAngles.far), armLengths),
    limb(shoulderNear, aim(armAngles.near), armLengths),
  ]
  const legs = [
    limb(hipFar, aim(legAngles.far), legLengths),
    limb(hipNear, aim(legAngles.near), legLengths),
  ]

  // A foot points the way the figure faces.
  const feet = legs.map((leg) => {
    const ankle = leg[leg.length - 1]
    const toe = side
      ? at(ankle.x + P.footLength * sign, ankle.y)
      : at(ankle.x, ankle.y)
    return side ? [ankle, toe] : [at(ankle.x - P.footLength * 0.4, ankle.y), at(ankle.x + P.footLength * 0.4, ankle.y)]
  })

  // The torso, as a simple tapered box from shoulders to hips.
  const torso = [
    at(-shoulderX - torsoW * 0.1, P.shoulderY),
    at(shoulderX + torsoW * 0.1, P.shoulderY),
    at(hipX + torsoW * 0.25, P.hipY),
    at(-hipX - torsoW * 0.25, P.hipY),
  ]

  const headCentre = at(
    side ? sign * P.headR * 0.18 : 0,
    P.headY + P.headR * HEAD_DROP[pose]
  )

  // The hair sits as a cap over the upper skull, cut off at the brow.
  const hair: FigurePoint[] = []
  for (let i = 0; i <= 18; i++) {
    const a = Math.PI + (i / 18) * Math.PI
    hair.push(
      at(
        headCentre.x + Math.cos(a) * P.headR * 1.04,
        headCentre.y + Math.sin(a) * P.headR * 1.04
      )
    )
  }
  hair.push(at(headCentre.x + P.headR * 1.04, headCentre.y - P.headR * 0.3))
  hair.push(at(headCentre.x - P.headR * 1.04, headCentre.y - P.headR * 0.3))

  /* ── the face ───────────────────────────────────────────────────────── */

  const eyeY = headCentre.y - P.headR * 0.08
  const eyeX = P.headR * 0.36
  // In profile the eye sits well forward, just behind the brow, rather than
  // in the middle of the skull where a front-view eye belongs.
  const eyes: FigurePoint[] = side
    ? [at(headCentre.x + P.headR * 0.44 * sign, eyeY - P.headR * 0.04)]
    : [at(headCentre.x - eyeX, eyeY), at(headCentre.x + eyeX, eyeY)]

  const mouthY = headCentre.y + P.headR * 0.42
  const mouthW = P.headR * 0.34
  // And the mouth goes on the front of the face, under the nose.
  const mouthCentre = side ? headCentre.x + P.headR * 0.56 * sign : headCentre.x
  const curve =
    spec.expression === "happy"
      ? P.headR * 0.16
      : spec.expression === "tired"
        ? -P.headR * 0.1
        : 0
  const mouth = [
    at(mouthCentre - mouthW * (side ? 0.5 : 1), mouthY),
    at(mouthCentre, mouthY + curve),
    at(mouthCentre + mouthW * (side ? 0.5 : 1), mouthY),
  ]

  /* -- the tip forward, applied to everything above the hips ----------- */

  const lean = (q: FigurePoint): FigurePoint => turnAbout(q, hipCentre, tip)
  const leanAll = (list: FigurePoint[]) => list.map(lean)

  /**
   * Put the feet on the floor, whatever the pose is doing.
   *
   * A pose arranges joints and has no idea how far down they end up: sitting
   * folds the legs and leaves the heels well above where standing leaves
   * them. Anchoring the figure at a nominal feet line therefore floated
   * everyone who was not standing - which is exactly what a chair hanging in
   * mid-air looks like.
   *
   * So the LOWEST point the figure actually reaches is found, and everything
   * is shifted so that point lands on the base. Nobody can hover after this,
   * in any pose, including poses added later.
   */
  const touching = [...legs, ...feet].flat()
  const lowest = touching.length ? Math.max(...touching.map((q) => q.y)) : 1
  const drop = 1 - lowest
  const ground = (q: FigurePoint): FigurePoint => ({ x: q.x, y: q.y + drop })
  const groundAll = (list: FigurePoint[]) => list.map(ground)

  const settledHip = ground(hipCentre)
  const settledHead = ground(lean(headCentre))

  /* -- a seat, where the pose implies one ------------------------------ */

  let seat: FigurePoint[] | undefined
  if (pose === "sit" || pose === "drive" || pose === "lean") {
    // Built from the hip AFTER the figure has been grounded, and its front
    // leg runs all the way down to the floor - a chair whose legs stop in
    // mid-air is the same defect as a person whose feet do.
    const back = settledHip.x + (side ? -sign * 0.16 : -0.18)
    const front = settledHip.x + (side ? sign * 0.18 : 0.18)
    const seatY = settledHip.y + 0.05
    seat = [
      at(back, seatY - 0.36),
      at(back, seatY),
      at(front, seatY),
      at(front, 1),
    ]
  }

  /* -- the profile edge ------------------------------------------------ */

  let profile: FigurePoint[] | undefined
  let ear: FigurePoint | undefined
  if (side) {
    const r = P.headR
    const f = sign
    // Traced down the facing edge - brow, nose, under-nose, lip, chin - then
    // closed back round the skull.
    profile = [
      at(settledHead.x + f * r * 0.12, settledHead.y - r * 1.0),
      at(settledHead.x + f * r * 0.8, settledHead.y - r * 0.45),
      at(settledHead.x + f * r * 0.76, settledHead.y - r * 0.08),
      at(settledHead.x + f * r * 1.2, settledHead.y + r * 0.2),
      at(settledHead.x + f * r * 0.78, settledHead.y + r * 0.3),
      at(settledHead.x + f * r * 0.82, settledHead.y + r * 0.58),
      at(settledHead.x + f * r * 0.46, settledHead.y + r * 0.88),
      at(settledHead.x - f * r * 0.12, settledHead.y + r * 0.98),
      at(settledHead.x - f * r * 0.86, settledHead.y + r * 0.5),
      at(settledHead.x - f * r * 1.0, settledHead.y - r * 0.28),
      at(settledHead.x - f * r * 0.58, settledHead.y - r * 0.92),
    ]
    // Well back on the skull and small. At a third of a radius it sat on
    // the cheek at the same size as the eye, which read as a second eye.
    ear = at(settledHead.x - f * r * 0.56, settledHead.y + r * 0.12)
  }

  return {
    head: { centre: settledHead, r: P.headR },
    hair: groundAll(leanAll(hair)),
    torso: groundAll(leanAll(torso)),
    arms: arms.map((a) => groundAll(leanAll(a))),
    legs: legs.map(groundAll),
    feet: feet.map(groundAll),
    eyes: groundAll(leanAll(eyes)),
    mouth: groundAll(leanAll(mouth)),
    profile,
    ear,
    seat,
  }
}

/**
 * How far through a walk cycle at this moment.
 *
 * Two strides a second, which reads as an unhurried walk at the sizes this
 * film uses. Derived from the clock rather than authored, because a document
 * that has to state the phase of every footfall is a document nobody writes.
 */
export function walkPhase(seconds: number, pace = 1.1): number {
  return (seconds * pace) % 1
}
