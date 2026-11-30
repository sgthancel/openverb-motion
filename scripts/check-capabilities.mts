/**
 * The registry has to agree with the renderer, in both directions.
 *
 * A capability list is only worth having if it cannot drift. Two ways it can:
 *
 *   - It claims something is drawn and it is not. That is the `kind: "image"`
 *     bug exactly - the kind was in this renderer's valid-kinds list under a
 *     comment saying the renderer draws it, and nothing drew it.
 *   - It claims something is NOT drawn when it is. Then the linter nags
 *     authors away from a feature that works.
 *
 * So each entry is executed. A `drawn: true` kind has to put calls on a
 * canvas; a `drawn: false` one has to put none, AND has to be reported by the
 * linter so the author is told rather than left with a blank frame.
 *
 *   node --experimental-strip-types scripts/check-capabilities.mts
 */
import { createRequire } from "node:module"

const require_ = createRequire(import.meta.url)
const { drawAnnotations, drawAnnotationLabels } = require_("../dist/draw-annotations.js")
const { lintGeoStory } = require_("../dist/lint.js")
const {
  CAPABILITIES,
  KIND_CAPABILITIES,
  TWEEN_CAPABILITIES,
  registryDrift,
  namesOf,
} = require_("../dist/capabilities.js")

let failures = 0
const fail = (why: string) => {
  failures++
  console.log(`  FAIL  ${why}`)
}
const ok = (what: string) => console.log(`  ok    ${what}`)

const FRAME = { width: 1920, height: 1080 }
const SCENES: unknown = [{ id: "s", start: 0, end: 20, annotationIds: ["a"] }]

function callsFor(annotation: unknown): number {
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
    arc: bump, ellipse: bump, rect() {},
    fill: bump, stroke: bump, fillRect: bump,
    fillText: bump, strokeText() {},
    drawImage: bump,
    translate() {}, rotate() {}, setLineDash() {}, clip() {},
    createLinearGradient: () => ({ addColorStop() {} }),
  }
  // BOTH passes. `kind: text` is skipped by the shape pass on purpose - a
  // text annotation IS its label - so counting only the shape pass reported
  // text as undrawn, which is a bug in the probe and not in the renderer.
  // A kind counts as drawn if either pass puts it on the canvas.
  drawAnnotations(
    context as never,
    [annotation] as never,
    SCENES as never,
    10,
    null,
    1.5,
    14,
    FRAME
  )
  drawAnnotationLabels(
    context as never,
    [annotation] as never,
    SCENES as never,
    10,
    null,
    1.5,
    14,
    FRAME
  )
  return calls
}

/** A minimal annotation of each kind, with everything that kind needs. */
function specimen(kind: string): Record<string, unknown> {
  const common = { id: "a", kind, space: "canvas", style: { color: "#4FC3F7" } }
  switch (kind) {
    case "circle":
      return { ...common, radius: 8, geometry: { type: "Point", coordinates: [50, 50] } }
    case "marker":
      return { ...common, geometry: { type: "Point", coordinates: [50, 50] } }
    case "text":
      return { ...common, label: "words", geometry: { type: "Point", coordinates: [50, 50] } }
    case "line":
      return {
        ...common,
        smooth: false,
        geometry: { type: "LineString", coordinates: [[10, 50], [90, 50]] },
      }
    case "polygon":
      return {
        ...common,
        smooth: false,
        geometry: {
          type: "Polygon",
          coordinates: [[[20, 20], [80, 20], [80, 70], [20, 20]]],
        },
      }
    case "chart":
      return {
        ...common,
        chart: "bars",
        size: [40, 25],
        series: [
          { label: "a", value: 1 },
          { label: "b", value: 3 },
        ],
        geometry: { type: "Point", coordinates: [50, 50] },
      }
    case "image":
      return {
        ...common,
        url: "https://example.com/a.jpg",
        geometry: { type: "Point", coordinates: [50, 50] },
      }
    default:
      return { ...common, geometry: { type: "Point", coordinates: [50, 50] } }
  }
}

function docFor(annotation: Record<string, unknown>) {
  return {
    name: "probe",
    version: "1.0.0",
    profile: "geostory",
    story: { title: "probe" },
    settings: { default_space: "canvas", default_duration: 20 },
    basemaps: [],
    audio: [],
    media: [],
    layers: [],
    places: [],
    annotations: [annotation],
    scenes: [
      {
        id: "s",
        sequence: 1,
        title: "s",
        annotation_ids: [annotation.id],
        timing: { mode: "fixed", intended: 20 },
        content: { caption: "c" },
      },
    ],
    attribution: ["probe"],
  }
}

console.log("\nthe capability registry, against the renderer\n")

/* ── the registry agrees with the evaluator ───────────────────────────── */

const drift = registryDrift()
if (drift.length) {
  for (const complaint of drift) fail(complaint)
} else {
  ok(`registry and evaluator list the same ${TWEEN_CAPABILITIES.length} tween properties`)
}

/* ── every kind: drawn means drawn ────────────────────────────────────── */

for (const entry of KIND_CAPABILITIES) {
  const calls = callsFor(specimen(entry.name))
  if (entry.drawn && calls === 0) {
    fail(`registry says "${entry.name}" is drawn, and it made no drawing calls`)
  } else if (!entry.drawn && calls > 0) {
    fail(`registry says "${entry.name}" is NOT drawn, and it made ${calls} drawing calls`)
  } else {
    ok(
      `"${entry.name}" ${entry.drawn ? `draws (${calls} calls)` : "draws nothing, as recorded"}`
    )
  }
}

/* ── an undrawable kind is REPORTED, not merely absent ────────────────── */

for (const entry of KIND_CAPABILITIES.filter((e: { drawn: boolean }) => !e.drawn)) {
  const findings = lintGeoStory(docFor(specimen(entry.name)) as never) as Array<{
    rule: string
    severity: string
    where: string
  }>
  const told = findings.find((f) => f.rule === "kind-not-drawn" && f.where === "a")
  if (!told) {
    fail(
      `"${entry.name}" draws nothing and the linter says nothing about it - which is the silent failure this registry exists to stop`
    )
  } else {
    ok(`"${entry.name}" is reported as kind-not-drawn (${told.severity})`)
  }
}

/* ── a drawable kind is NOT nagged about ──────────────────────────────── */

{
  const noise: string[] = []
  for (const entry of KIND_CAPABILITIES.filter((e: { drawn: boolean }) => e.drawn)) {
    const findings = lintGeoStory(docFor(specimen(entry.name)) as never) as Array<{
      rule: string
    }>
    if (findings.some((f) => f.rule === "kind-not-drawn" || f.rule === "unknown-kind")) {
      noise.push(entry.name)
    }
  }
  if (noise.length) fail(`kinds that work are being reported as broken: ${noise.join(", ")}`)
  else ok("no drawable kind is reported as undrawable")
}

/* ── tween properties: reported when not applied ──────────────────────── */

for (const entry of TWEEN_CAPABILITIES) {
  const subject = {
    ...specimen("line"),
    tween: [{ property: entry.name, to: entry.name === "pos" ? [90, 20] : 5, at: 0, duration: 4 }],
  }
  const findings = lintGeoStory(docFor(subject) as never) as Array<{ rule: string }>
  const told = findings.some((f) => f.rule === "tween-not-drawn")
  if (!entry.drawn && !told) {
    fail(`tween on "${entry.name}" does nothing and the linter does not say so`)
  } else if (entry.drawn && told) {
    fail(`tween on "${entry.name}" works and the linter calls it undrawn`)
  } else {
    ok(`tween "${entry.name}" ${entry.drawn ? "applies, and is not nagged about" : "is reported as not applied"}`)
  }
}

/* ── typos are caught ─────────────────────────────────────────────────── */

{
  const typo = {
    ...specimen("line"),
    tween: [{ property: "colour", to: "#fff", at: 0, duration: 2, easing: "wobble" }],
  }
  const rules = (lintGeoStory(docFor(typo) as never) as Array<{ rule: string }>).map(
    (f) => f.rule
  )
  if (!rules.includes("unknown-tween-property")) {
    fail("a misspelled tween property is not reported")
  } else if (!rules.includes("unknown-easing")) {
    fail("a misspelled easing is not reported")
  } else {
    ok("a misspelled property and easing are both reported")
  }
}

{
  const clash = {
    ...specimen("line"),
    draw: { at: 0, duration: 2 },
    animate: { direction: "forward", speed: 100, particles: 0 },
  }
  const rules = (lintGeoStory(docFor(clash) as never) as Array<{ rule: string }>).map(
    (f) => f.rule
  )
  if (!rules.includes("draw-with-animate")) {
    fail("`draw` alongside `animate` is not reported, and the flow pass ignores `draw`")
  } else {
    ok("`draw` alongside `animate` is reported")
  }
}

{
  const wrongKind = { ...specimen("marker"), draw: 2 }
  const rules = (lintGeoStory(docFor(wrongKind) as never) as Array<{ rule: string }>).map(
    (f) => f.rule
  )
  if (!rules.includes("draw-needs-a-path")) {
    fail("`draw` on a kind with no path is not reported")
  } else {
    ok("`draw` on a marker is reported as having no path to stroke")
  }
}

/* ── a clean document stays clean ─────────────────────────────────────── */

{
  const good = {
    ...specimen("line"),
    draw: { at: 0, duration: 2, easing: "ease-in-out" },
    tween: [{ property: "color", to: "#ffffff", at: 2, duration: 2, easing: "spring" }],
  }
  const findings = lintGeoStory(docFor(good) as never) as Array<{
    rule: string
    message: string
  }>
  const complaints = findings.filter(
    (f) => f.rule.startsWith("tween") || f.rule.startsWith("draw") || f.rule.startsWith("unknown")
  )
  if (complaints.length) {
    fail(
      `a correct document is being complained about: ${complaints.map((c) => c.rule).join(", ")}`
    )
  } else {
    ok("a correct `draw` + `tween` document produces no complaints")
  }
}

console.log(
  `\nregistry v${CAPABILITIES.version}: ` +
    `${namesOf(CAPABILITIES.kinds).length} kinds, ` +
    `${CAPABILITIES.tween.filter((e: { drawn: boolean }) => e.drawn).length}/${CAPABILITIES.tween.length} tween properties applied, ` +
    `${CAPABILITIES.easings.length} easings`
)
console.log(`${failures} failure(s)\n`)
process.exit(failures ? 1 : 0)
