/**
 * Groups: do several elements move together about one shared point?
 *
 * A group is not a new drawing path. The renderer can already turn, grow and
 * move an element (`tween`) about a stated point (`pivot`), so a group is
 * sugar: distribute the tween across the members and make them agree on the
 * pivot. That makes it a pure function over the document, which is what this
 * checks - no canvas needed, and every host reading `tween` gets groups
 * without implementing them.
 *
 * THE PIVOT IS THE WHOLE POINT. Rotating four elements each about their own
 * centre spins them in place; rotating them about a shared centre swings them
 * round each other. So the sharpest assertion here is not "a tween was
 * added" - it is that the pivot every member ends up with is the SAME one,
 * and that it is the mean of their vertices rather than any one member's.
 *
 *   node --experimental-strip-types scripts/check-groups.mts
 */
import { createRequire } from "node:module"

const require_ = createRequire(import.meta.url)
const { withSpaces } = require_("../dist/space.js")
const { tweensOf } = require_("../dist/tween.js")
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

const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol

/* ── a document with a group in it ────────────────────────────────────── */

const SPIN = { property: "rotate", to: 90, at: 1, duration: 3, easing: "linear" }

/**
 * Three members whose vertices average to a point that is NOT any of their
 * own centres - so a shared pivot is distinguishable from a per-element one.
 *
 * Vertices: (0,0) (20,0) for the line, (40,60) for one marker, (60,60) for
 * the other. Mean = (30, 30).
 */
function docWith(extra: Record<string, unknown> = {}) {
  return {
    name: "probe",
    version: "1.0.0",
    profile: "geostory",
    story: { title: "probe" },
    settings: { default_space: "canvas", default_duration: 20 },
    basemaps: [], audio: [], media: [], layers: [], places: [],
    annotations: [
      {
        id: "bar",
        kind: "line",
        smooth: false,
        geometry: { type: "LineString", coordinates: [[0, 0], [20, 0]] },
        style: { color: "#4FC3F7" },
      },
      {
        id: "left",
        kind: "marker",
        geometry: { type: "Point", coordinates: [40, 60] },
        style: { color: "#D9A05B" },
      },
      {
        id: "right",
        kind: "marker",
        geometry: { type: "Point", coordinates: [60, 60] },
        style: { color: "#E2899B" },
      },
      {
        id: "outsider",
        kind: "marker",
        geometry: { type: "Point", coordinates: [90, 90] },
        style: { color: "#90A4AE" },
      },
    ],
    scenes: [
      {
        id: "s",
        sequence: 1,
        title: "s",
        annotation_ids: ["bar", "left", "right", "outsider"],
        timing: { mode: "fixed", intended: 20 },
        content: { caption: "c" },
      },
    ],
    attribution: ["probe"],
    ...extra,
  }
}

const GROUP = { id: "g", members: ["bar", "left", "right"], tween: [SPIN] }

const resolve = (extra: Record<string, unknown> = {}) => {
  const out = new Map<string, Record<string, unknown>>()
  for (const a of withSpaces(docWith(extra)) as Array<Record<string, unknown>>) {
    out.set(String(a.id), a)
  }
  return out
}

console.log("\ngroups, compiled onto their members\n")

/* ── nothing happens without a group ──────────────────────────────────── */

check(
  "a document with no groups is untouched",
  () => {
    const plain = resolve()
    return [...plain.values()].every((a) => a.tween === undefined && a.pivot === undefined)
  },
  () => {
    const grouped = resolve({ groups: [GROUP] })
    return [...grouped.values()].every((a) => a.tween === undefined)
  }
)

/* ── the tween reaches every member, and only the members ─────────────── */

check(
  "each member gets the group's tween",
  () => {
    const got = resolve({ groups: [GROUP] })
    return ["bar", "left", "right"].every((id) => {
      const tracks = tweensOf(got.get(id))
      return tracks.length === 1 && tracks[0].property === "rotate" && tracks[0].to === 90
    })
  },
  () => tweensOf(resolve().get("bar")).length === 1
)

check(
  "an element outside the group is left alone",
  () => {
    const got = resolve({ groups: [GROUP] })
    const outsider = got.get("outsider")!
    return outsider.tween === undefined && outsider.pivot === undefined
  },
  () => {
    const got = resolve({ groups: [GROUP] })
    return got.get("bar")!.tween === undefined
  }
)

/* ── the shared pivot, which is the reason groups exist ───────────────── */

check(
  "every member shares ONE pivot, not its own centre",
  () => {
    const got = resolve({ groups: [GROUP] })
    const pivots = ["bar", "left", "right"].map((id) => JSON.stringify(got.get(id)!.pivot))
    return pivots[0] === pivots[1] && pivots[1] === pivots[2]
  },
  () => {
    // Each element's OWN centre differs, so if the pivots were per-element
    // this comparison would not hold - which is what makes the check real.
    const centres = [
      JSON.stringify([10, 0]),
      JSON.stringify([40, 60]),
      JSON.stringify([60, 60]),
    ]
    return centres[0] === centres[1] && centres[1] === centres[2]
  }
)

check(
  "the shared pivot is the mean of every vertex the members have between them",
  () => {
    const got = resolve({ groups: [GROUP] })
    const pivot = got.get("bar")!.pivot as [number, number]
    // (0,0) (20,0) (40,60) (60,60) -> (30, 30)
    return near(pivot[0], 30) && near(pivot[1], 30)
  },
  () => {
    const got = resolve({ groups: [GROUP] })
    const pivot = got.get("bar")!.pivot as [number, number]
    // The mean of the members' CENTRES would be ((10+40+60)/3, (0+60+60)/3)
    // = (36.67, 40) - a different point, so this must not pass.
    return near(pivot[0], 110 / 3) && near(pivot[1], 40)
  }
)

check(
  "an explicit group pivot wins over the computed one",
  () => {
    const got = resolve({ groups: [{ ...GROUP, pivot: [50, 50] }] })
    const pivot = got.get("bar")!.pivot as [number, number]
    return near(pivot[0], 50) && near(pivot[1], 50)
  },
  () => {
    const got = resolve({ groups: [GROUP] })
    const pivot = got.get("bar")!.pivot as [number, number]
    return near(pivot[0], 50) && near(pivot[1], 50)
  }
)

check(
  "a member's own pivot survives the group",
  () => {
    const doc = docWith({ groups: [GROUP] })
    ;(doc.annotations[0] as Record<string, unknown>).pivot = [7, 7]
    const got = new Map<string, Record<string, unknown>>()
    for (const a of withSpaces(doc) as Array<Record<string, unknown>>) {
      got.set(String(a.id), a)
    }
    const mine = got.get("bar")!.pivot as [number, number]
    const theirs = got.get("left")!.pivot as [number, number]
    return near(mine[0], 7) && near(theirs[0], 30)
  },
  () => {
    const got = resolve({ groups: [GROUP] })
    const mine = got.get("bar")!.pivot as [number, number]
    return near(mine[0], 7)
  }
)

/* ── ordering: a member can pull out of the group's move ──────────────── */

check(
  "a member's own track comes last, so it wins on the same property",
  () => {
    const doc = docWith({ groups: [GROUP] })
    ;(doc.annotations[1] as Record<string, unknown>).tween = [
      { property: "rotate", to: 0, at: 1, duration: 3 },
    ]
    const got = new Map<string, Record<string, unknown>>()
    for (const a of withSpaces(doc) as Array<Record<string, unknown>>) {
      got.set(String(a.id), a)
    }
    const tracks = tweensOf(got.get("left"))
    return tracks.length === 2 && tracks[0].to === 90 && tracks[1].to === 0
  },
  () => {
    const tracks = tweensOf(resolve({ groups: [GROUP] }).get("left"))
    return tracks.length === 2 && tracks[0].to === 90 && tracks[1].to === 0
  }
)

check(
  "two groups claiming one element apply both moves, in document order",
  () => {
    const got = resolve({
      groups: [
        GROUP,
        { id: "g2", members: ["left"], tween: [{ property: "scale", to: 2, at: 0, duration: 1 }] },
      ],
    })
    const tracks = tweensOf(got.get("left"))
    return (
      tracks.length === 2 &&
      tracks[0].property === "rotate" &&
      tracks[1].property === "scale"
    )
  },
  () => tweensOf(resolve({ groups: [GROUP] }).get("left")).length === 2
)

/* ── groups that do nothing are reported, not silently dropped ────────── */

const rulesFor = (extra: Record<string, unknown>) =>
  (lintGeoStory(docWith(extra) as never) as Array<{ rule: string }>).map((f) => f.rule)

check(
  "a group with no tween is reported",
  () => rulesFor({ groups: [{ id: "g", members: ["bar"] }] }).includes("group-no-tween"),
  () => rulesFor({ groups: [GROUP] }).includes("group-no-tween")
)

check(
  "a member that is not an annotation is reported",
  () =>
    rulesFor({ groups: [{ id: "g", members: ["ghost"], tween: [SPIN] }] }).includes(
      "group-member-missing"
    ),
  () => rulesFor({ groups: [GROUP] }).includes("group-member-missing")
)

check(
  "a group with no members is reported",
  () => rulesFor({ groups: [{ id: "g", tween: [SPIN] }] }).includes("group-no-members"),
  () => rulesFor({ groups: [GROUP] }).includes("group-no-members")
)

check(
  "`groups` that is not a list is reported",
  () => rulesFor({ groups: GROUP }).includes("groups-not-a-list"),
  () => rulesFor({ groups: [GROUP] }).includes("groups-not-a-list")
)

check(
  "members in different spaces are an error, because the pivot would land nowhere",
  () => {
    const doc = docWith({ groups: [GROUP] })
    // `left` in degrees while the rest are percentages of the frame.
    ;(doc.annotations[1] as Record<string, unknown>).space = "geo"
    const rules = (lintGeoStory(doc as never) as Array<{ rule: string }>).map((f) => f.rule)
    return rules.includes("group-mixed-spaces")
  },
  () => rulesFor({ groups: [GROUP] }).includes("group-mixed-spaces")
)

check(
  "mixed spaces are accepted once the pivot is stated explicitly",
  () => {
    const doc = docWith({ groups: [{ ...GROUP, pivot: [50, 50] }] })
    ;(doc.annotations[1] as Record<string, unknown>).space = "geo"
    const rules = (lintGeoStory(doc as never) as Array<{ rule: string }>).map((f) => f.rule)
    return !rules.includes("group-mixed-spaces")
  },
  () => {
    const doc = docWith({ groups: [GROUP] })
    ;(doc.annotations[1] as Record<string, unknown>).space = "geo"
    const rules = (lintGeoStory(doc as never) as Array<{ rule: string }>).map((f) => f.rule)
    return !rules.includes("group-mixed-spaces")
  }
)

check(
  "a correct group produces no complaints",
  () => !rulesFor({ groups: [GROUP] }).some((r) => r.startsWith("group")),
  () => !rulesFor({ groups: [{ id: "g", members: ["ghost"] }] }).some((r) => r.startsWith("group"))
)

console.log(`\n${probes} assertions, ${failures} failed, ${blind} blind\n`)
process.exit(failures || blind ? 1 : 0)
