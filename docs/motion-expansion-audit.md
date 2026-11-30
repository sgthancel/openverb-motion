# OpenVerb Motion — Capability Audit and Expansion Roadmap

Audited against `@openverb/motion` **0.4.0**, commit `65f88c7`, 17 files in `src/`, plus the
20 films in `map-interface/public/motion-examples/` and the lab page at
`map-interface/app/lab/motion/page.tsx`.

## How to read this

Every line is marked:

- **VERIFIED** — read from source, or measured by running code against the films. Reproducible.
- **PROPOSED** — a design suggestion. Not a claim about the current renderer.

No capability is described as existing unless it was verified. Where a brief requirement and
the verified state conflict, the conflict is stated rather than smoothed over.

### Evidence base (VERIFIED)

Measured across all 20 films by parsing them and tallying:

```
20 films, 190 scenes, 1,835 annotations

kinds       text 1043 (57%)   line 394   marker 300   circle 60   polygon 37   chart 1
emphasis    body 415   caption 367   display 175   title 162            (on 1,119)
enter       fade 814   rise 663   left 53   right 14   typewriter 10   fall 4   (on 1,558)
style keys  color 1819   weight 491   fill_opacity 97      ← and nothing else, ever
exit        2 of 1,835
stagger     2 of 190 scenes
cameras     0 of 190 scenes      basemaps 0      layers 0      place_id 5
themes      paper x10   midnight x6   rose x1   mono x1   none x2
```

Two measurements that drive most of this roadmap:

1. **224 of the 272 `animate` blocks set `particles: 0`.** The films declare a particle flow
   purely to get a line that draws itself on, then switch the particles off. 82% of animated
   lines want stroke-on and have to ask for a particle system to get it.
2. **2,295 point annotations share an exact x or y with another in the same document.** Every
   row and column in all twenty films is kept aligned by typing the same number repeatedly.

---

## 1. Two corrections to the brief

### 1.1 The camera is not unused — it is inapplicable (VERIFIED)

The brief asks why none of the 190 scenes use camera movement, and suggests investigating
before adding camera fields. The investigation resolves cleanly:

Motion's camera is **geographic**. `cameraFor` reads `camera.frame.bounds`, `camera.center`
and `camera.zoom` as longitude/latitude/tile-zoom; `cameraAtTime` interpolates between
per-scene cameras with the `FLIGHT` durations in `raster.ts:145`; `toScreen` projects
lng/lat through Web Mercator against a tile pyramid.

All 20 films declare `default_space: canvas`, and carry `basemaps: []` and `places: []`.
Coordinates are percentages of the frame, not degrees. **There is no geography for the
geographic camera to move over.** The films are not declining a feature; the feature does not
address them.

This materially changes the camera category. A canvas camera — pan, zoom and rotate over a
persistent composition — is **a new subsystem, not a wiring job**. It cannot reuse
`cameraFor`/`toScreen`. It is, however, the single highest-leverage item in the brief, because
it is what makes "build one diagram and move around it" possible instead of rebuilding the
diagram per scene.

### 1.2 Themes work; I previously framed this wrongly

Earlier in this work I presented theme handling as a defect. That was the wrong frame and I am
correcting it rather than carrying it forward.

**VERIFIED:** themes are implemented and in real use — 7 presets, 14 colour slots, 4 font
roles, a declared-webfont list and an emphasis scale, with 18 of 20 films carrying a `theme`
block and 10 of them being deliberate `-paper` variants. They work.

The one verified narrow gap: `paintOf` (`draw-annotations.ts:37`) does not receive the theme,
so an annotation with **no** `style` falls back to a hardcoded `#4FC3F7` on every preset. No
film relies on this — 1,819 of 1,835 annotations set `style.color` explicitly. It is a
low-priority tidy, **not** a defect to headline, and the films' explicit colours are an
authorial choice, not duplication to be eliminated.

The brief's actual theme request — more presets, design tokens, richer typography — is
additive and is treated that way in category 8 and 9 below.

### 1.2b Correction: exits were already better than I said

An earlier version of this document stated that `exit` is used twice in 1,835
annotations "because fade is all there is." **That was wrong.** `entranceAt`
runs `exit` through the same `offsetFor` as `enter`, so `rise`, `fall`, `left`
and `right` all work as exits today and always have.

The accurate statement: `exit` appears on 2 of 1,835 annotations and both are
`fade` — so the directional exits work and nobody has reached for them. That
is an adoption fact, not a capability gap, and it changes what is worth
building: the missing exits are the ones needing new machinery (`shrink`,
`wipe`), not the directional ones.

### 1.3 A conflict in the brief worth naming

The brief requires "the renderer should report when a feature is unsupported instead of
silently ignoring it."

**VERIFIED:** the format's schema sets `additionalProperties: true` at every level (24
occurrences in `openverb-geostory/src/schema.ts`), and `schema.ts:8` states the rule
explicitly — unknown fields must round-trip. The schema therefore *cannot* be the place that
rejects unknown properties without breaking a core format guarantee.

**Resolution (PROPOSED):** detection belongs in a **capability registry + lint**, not the
schema. `lint.ts` already has the hook — the `unknown-kind` rule and its `KINDS` list. The
registry becomes the single list of what this renderer version draws; the linter reports
anything declared-but-undrawable as a warning with a named rule; the schema keeps round-tripping.
This also fixes the one live instance of the problem, below.

### 1.4 The existing instance of silent-ignore (VERIFIED)

`kind: "image"` is declared in `AnnotationKind` (`openverb-geostory/src/types.ts:300`) **and**
listed in Motion's own `KINDS` in `lint.ts:37` under a comment reading *"Annotation kinds the
renderer draws"* — and nothing draws it. Proven against a recording canvas, with a circle as
control:

```
circle draws: ["arc","fill","stroke"]
image  draws: []
lint findings about the image: []
```

It validates, it lints clean, it renders nothing. The format also declares no fields to carry
a picture on an annotation (no `url`/`src`/size; only `chart` got a `size`). Media images via
the `media` registry are a separate path and **do** render.

---

## 2. Current capability inventory (VERIFIED)

### Renderer surface

| Area | What exists | Where |
|---|---|---|
| Frame composition | `renderFrame` composes a whole frame; one published package, consumed by map-interface's player, AI studio, export dialog, label editor and landing preview | `raster.ts:926` |
| Spaces | `geo` (degrees) and `canvas` (percentages), chosen per annotation or via `settings.default_space` | `space.ts:30` |
| Canvas box | Canvas documents are drawn into a **hard-locked 16:9** rectangle, centred and letterboxed | `space.ts:64` |
| Shapes | circle, marker, line, polygon — with a dark casing stroke under each colour | `draw-annotations.ts:449-540` |
| Smoothing | Chaikin smoothing, per-annotation iterations, `smooth: false` honoured (58 uses) | `space.ts:223` |
| Labels | 4 emphasis levels, halo outlines, 8-position collision avoidance, leader lines with direction/length/elbow/arrowhead; `drawAnnotationLabels` returns `PlacedLabel[]` for hit-testing | `draw-annotations.ts:204,559` |
| Entrances | fade, rise, fall, left, right, typewriter — yielding `{alpha, dx, dy, reveal, progress}` | `entrance.ts:23,94` |
| Flow | direction/speed/reveal/fade_out/particles/particle/glow/color/width along a line | `flow.ts:30`, `draw-flow.ts:74` |
| Vehicles | `plane` or `dot` travelling a path across scenes | `draw-vehicle.ts:59,281` |
| Charts | `bars` or `line`, growing from a zero baseline | `draw-chart.ts:27,91` |
| Chrome | kicker, numbered title, dek, caption slab, legend (first 3, with swatches), note, scene counter, progress rail — proportional to the frame | `chrome.ts:60,179` |
| Media | images at 5 placements, `fit` panel/cover/contain, honours `opacity`, window from claiming scenes or explicit `at`/`until` | `timeline.ts:499,508` |
| Themes | 7 presets, 14 colour slots, 4 font roles, webfonts, emphasis scale, `themeForBasemap` | `theme.ts:57,110,138` |
| Timeline | scene windows, derived/fixed durations, `totalDuration`, `sceneAt` | `timeline.ts:88,110,127` |
| Narration | 4 voices, generated narration, measured timing, 0.45s breath, `holdForNarration` | `narrate.ts`, `narration-clock.ts` |
| Audio mixing | **narration only**, mono, one voice per scene | `narrate.ts:230` |
| Export | MP4 (avc) and WebM via mediabunny; 720p / 1080p / 4K / square / vertical; `canExport()` feature-detects | `export-video.ts:66,95` |
| Lint | 20 rules, errors and warnings, sorted | `lint.ts:86` |
| Geo camera | bounds-fit or center/zoom per scene, 4 transitions (`cut` 0s, `fade` 1.0s, `dissolve` 1.2s, `fly` 1.6s), `easeInOut` between shots | `timeline.ts:278`, `raster.ts:144` |

### The governing constraint (VERIFIED)

**Once an element arrives, nothing about it can ever change again.**

An entrance yields opacity, a dx/dy offset, a text-reveal fraction and a progress number, then
completes and the element is static for the rest of the scene. There is **no keyframe or tween
mechanism on an annotation** — `grep` for `keyframe|tween|lerp` across `src/` returns only
comments and the camera path. The only property Motion interpolates over time is the
geographic camera, and these films have none.

`rotate()` appears three times in the whole renderer — leader arrowheads, flow particles and
vehicle icons. **No annotation can rotate.** No annotation can scale, change colour, change
radius, move, or count.

### Measured consequences for responsive output (VERIFIED)

`canvasBox` locks canvas documents to 16:9 and letterboxes them into anything else:

```
1080p     1920 x 1080 at (0, 0)        composition fills 100.0% of frame
square    1080 x  607 at (0, 236)      composition fills  56.3% of frame
vertical  1080 x  607 at (0, 656)      composition fills  31.6% of frame
```

So the `square` and `vertical` export presets exist and run, but a canvas film rendered to
9:16 is a 16:9 composition with 656px bars top and bottom — not a portrait film. Responsive
output is **not** implemented for canvas documents; it is letterboxing.

---

## 3. Feature-gap matrix — all 24 categories

Status: **Impl** = implemented · **Part** = partially · **None** = absent.
Complexity: S / M / L / XL. Demand = evidence from the 20 films.

| # | Category | Status | Verified state | Demand evidence | Deps | Cx |
|---|---|---|---|---|---|---|
| 1 | Element keyframes / continuous property animation | **Impl** (phase 1) | `tween` with all 9 properties applied; one shared evaluator | — | — | done |
| 2 | Independent stroke drawing / path animation | **Impl** (phase 1) | `draw` strokes a path on with no particle flow | 224 of 272 animate blocks were faking it | 1 | done |
| 3 | Rotation, scaling, morphing, easing, transforms | **Part** (phase 1) | `rotate`, `scale`, `pivot`, 6 easings shared by enter/exit/tween/draw. **Morphing still absent** | `finding-north` turns the sky around Polaris | 1 | M |
| 4 | Sequencing, loops, staggering, synchronization | **Part** (phase 1) | `delay`, `duration`, `stagger`, and `repeat: { count, alternate }` on a tween. **No named events, no nested timelines** | `stagger` used in 2 of 190 scenes | 1 | M |
| 4a | Exits | **Impl** (phase 1) | the five directional types, plus `shrink`, plus named easing | `exit` used on 2 of 1,835, both `fade` | 1 | done |
| 5 | Emojis, SVG characters, expressions, gestures, actors | **None** | No actor concept of any kind | Social/historical films carry no human figures at all | 1, 13 | **XL** |
| 6 | Native application components (browser, phone, terminal, editor, cursor, dashboard…) | **None** | No device or UI component concept | `the-execution-layer` argues about software with 124 text + 23 lines | 1, 13 | **XL** |
| 7 | Expanded geometry, curves, arrows, dimensions, grids | **Part** | 4 shapes + smoothing. No arrow kind, no dash, no hatch, no gradient, no shadow, no arc/wedge, no rect, no bracket, no SVG import, no clip path | Arrows faked via flow; boxes faked via polygon (37 uses) | — | M |
| 8 | Rich typography, custom fonts, kinetic text | **Part** | 4 roles, declared webfonts, emphasis scale, halo, wrapping, char typewriter | typewriter **10 uses**; no word/line reveal for 124-element text scenes | 1 | M |
| 9 | Professional themes, design tokens, custom styling | **Part** | 7 presets, 14 slots, works well | Style vocabulary is only `color`/`weight`/`fill_opacity` | — | M |
| 10 | Images, SVG, video, sprites, portable assets | **Part** | Media images render (placements, fit, opacity). **No video, no sprites, no SVG elements, no Ken Burns**; `kind: image` annotation silently draws nothing | `media_ids` on 2 of 190 scenes | 1 | L |
| 11 | Camera movement, framing, tracking, zoom | **Part (geo) / None (canvas)** | Geo camera + 4 transitions. **No canvas camera** — see §1.1 | 0 of 190 scenes have a camera, because none can | 1 | L |
| 12 | Scene transitions, persistent actors, cross-scene state | **Part** | 4 transitions; annotation windows already span scenes continuously (`min(start)..max(end)`) | `the-age-of-vulnerability` builds its whole accumulating ruler on this | 1 | M |
| 13 | Declarative layout, grouping, anchors, responsive aspect | **Part** (phase 1) | `groups` move elements together about a shared pivot. **Layout containers and aspect-aware canvas still absent** | **2,295 hand-aligned coordinates**; vertical export fills 31.6% | — | **L** |
| 14 | Animated charts and data visualization | **Part** | `bars`/`line` only — no axes, scales, legends, stacked, scatter, Sankey, network, ranking | **1 chart in 1,835 annotations** | 1 | L |
| 15 | Scientific / mathematical / surveying / engineering visuals | **None** | No equations, vectors, angles, dimensions, profiles, curves, traverses | Surveying lessons are currently animated text | 1, 7 | **XL** |
| 16 | Shared primitives / GeoStory interoperability | **Impl** | One package; drawing code takes an injected `place(x,y)` and cannot tell geo from canvas | The lab page's whole thesis, and it holds | — | S |
| 17 | Narration, music, SFX, mixing, synced captions | **Part** | Narration generation, measured timing, scene hold, caption rendering with slab + fades | `buildTrack` mixes **narration only**; `kind: music`, `gain_db`, `duck` not mixed | — | M |
| 18 | Multi-track timeline, narration-derived timing | **Part** | Narration-derived scene duration **works** (`holdForNarration`, `withMeasuredTiming`) | No tracks, no named events, no nesting, no markers | 1 | L |
| 19 | Reusable components, templates, variables, data binding | **None** | No component, no variable, no expression, no repeat | 1,835 hand-written annotations; 10 near-duplicate `-paper` films | 13 | L |
| 20 | Chapters, partial render, caching, 10–30 min films | **None** | No chapter concept; no partial render; no cache; no checkpoint; no frame streaming | Longest scene observed: 64s | 18 | L |
| 21 | 2.5D / 3D | **None** | Flat 2D only | — | 1, 3 | **XL** |
| 22 | Interactive playback, accessibility, export formats | **Part** | MP4 + WebM, 5 resolutions, live player exists | No GIF, no SVG, no PNG, no frame sequence, no reduced-motion, no transcript export | — | M |
| 23 | Schema validation, capability discovery, lint, migration, AI tooling | **Part** (phase 1) | Capability registry checked against the renderer both ways; 46 lint rules; trace-based regression over all 21 documents. **No layout/asset/timeline validator, no migration tool** | — | — | M |
| 24 | Compatibility across rendering environments | **Part** | **Good news:** one renderer package, no duplicate copy in map-interface | Geo films draw via Leaflet layers in the live player but via canvas `renderFrame` on export — two paths for geo, one for canvas | 23 | M |

### Counts

**As first audited:** 1 implemented of 24, 12 partial, 11 missing entirely. The brief's
judgement was correct: the infrastructure was real and the content vocabulary mostly absent.

**After phase 1** (`4cb2d70`..`f35ae86`): **4 implemented, 12 partial, 8 missing.** Categories
1, 2, 4a and 16 are done; 3, 4, 13 and 23 moved forward, and each row above says what remains
in it.

Everything phase 1 added is verified against the renderer rather than asserted — 146
assertions across seven check scripts, each paired with a probe proving it can fail — and the
twenty existing films draw call-for-call as they did at `65f88c7`, established by recording a
baseline from that commit's compiled output and comparing the current build against it.

---

## 4. Proposed architecture (PROPOSED)

Five pieces, in dependency order. Everything in §3 hangs off these.

### 4.1 Timeline evaluator

One function, `valueAt(track, now)`, evaluating a property track to a value. Every animated
thing routes through it — element tweens, group transforms, the canvas camera, chart series,
actor timelines. Pure, so it is testable without a canvas.

The renderer is **already** evaluated per frame against a clock (`drawAnnotations(..., now,
...)`), so this plugs into an existing call shape rather than requiring a new render loop.

### 4.2 Scene graph with stable identities

Today an annotation is a flat record positioned absolutely. Introduce containers (`stack`,
`grid`, `row`, `group`) that resolve children's positions at evaluation time, while absolute
coordinates keep working untouched. Element ids stay stable across scenes — which the format
already supports, since an annotation's window is `min(start)..max(end)` over every scene
listing it.

### 4.3 Resolved style layer

One function turning a declared `style` into concrete paint, with the theme in scope. Accepts
today's literal `color: "#D9A05B"` **and** a token (`color: accent`). This is strictly
additive: 1,819 literal colours keep rendering identically.

### 4.4 Capability registry

A single exported list of what this version draws: kinds, style keys, tween-able properties,
entrance types, easings. Consumed by the linter (so declared-but-undrawable is a named
warning), by AI authoring tooling (so agents can ask instead of guess), and by a `--strict`
render mode. Fixes §1.3 and §1.4 without touching the schema's round-trip guarantee.

### 4.5 Component library boundary

General-purpose Motion (shapes, text, layout, actors, device frames) ships in
`@openverb/motion`. Specialised vocabularies — surveying, CAD, GIS, engineering — ship as
separate packages registering into the same primitives. Keeps the general renderer from
accumulating domain fields, which is what the brief asks for in category 15/16.

---

## 5. Proposed schema expansion (PROPOSED)

All additive. No existing field is renamed or removed.

### 5.1 Property tweens — the foundation

```yaml
- id: mk_age
  kind: marker
  pos: [10, 18]
  style: { color: accent }
  enter: { type: rise, delay: 3, duration: 1.2, easing: spring }
  tween:
    - property: pos
      to: [90, 18]
      at: 4
      duration: 20
      easing: ease-in-out
    - property: radius
      to: 3.5
      at: 4
      duration: 0.6
      easing: bounce
      repeat: { count: 3, alternate: true }
```

Tween-able properties proposed: `pos`, `radius`, `opacity`, `color`, `weight`,
`fill_opacity`, `rotate`, `scale`, `value`.

### 5.2 Stroke-on without a particle flow

Replaces the `particles: 0` idiom used by 224 annotations. The old form keeps working.

```yaml
- id: a01_expose
  kind: line
  draw: { at: 16, duration: 1.6, easing: ease-out }
```

### 5.3 Counting numbers

```yaml
- id: n_count
  kind: text
  emphasis: display
  label: "{value} years"
  value: { from: 0, to: 41, at: 2, duration: 4, format: integer }
```

### 5.4 Groups and transforms

```yaml
groups:
  - id: g_ruler
    members: [a_axis, mk_0, mk_10, mk_20, mk_30, mk_40]
    tween:
      - property: rotate
        to: 15
        at: 8
        duration: 2
        pivot: [50, 18]
```

### 5.5 Declarative layout

```yaml
- id: blk_intro
  kind: stack
  pos: [50, 40]
  layout: { direction: vertical, gap: 4, align: center }
  children:
    - { kind: text, emphasis: display, label: "Nought to forty" }
    - { kind: text, emphasis: body, label: "A life, measured" }
```

### 5.6 Canvas camera

A separate field from the geographic `camera`, because it is a different projection (§1.1).

```yaml
scenes:
  - id: sc_03
    view:
      center: [30, 60]
      zoom: 2.2
      at: 0
      duration: 3
      easing: ease-in-out
      track: g_ruler        # or follow an element
```

### 5.7 Focus — highlight and dim

```yaml
scenes:
  - id: sc_07
    focus:
      - at: 12
        emphasize: [a_gap, a_gaplab]
        dim: 0.25
```

### 5.8 Connectors that attach to elements

```yaml
- id: c_link
  kind: connector
  from: ui_browser
  to: db_store
  route: orthogonal
  arrow: end
  draw: { at: 3, duration: 1 }
```

### 5.9 Actors

```yaml
actors:
  - id: presenter
    kind: character
    preset: flat-adult
    palette: { skin: "#C98A5E", hair: "#2B1D14", top: accent }
    pos: [24, 62]
    timeline:
      - { at: 0, action: enter }
      - { at: 2, action: point, target: blk_intro }
      - { at: 5, expression: surprised }
      - { at: 8, action: walk, to: [72, 62], duration: 2.5 }
      - { at: 11, say: "This is the gap.", bubble: speech }
```

### 5.10 Device / application frames

```yaml
- id: ui_browser
  kind: device
  device: browser
  pos: [50, 50]
  size: [60, 42]
  screen:
    url: "openverb.org"
    timeline:
      - { at: 1, action: type, into: address, text: "openverb.org" }
      - { at: 3, action: navigate }
      - { at: 4, action: scroll, to: 0.4, duration: 1.5 }
  cursor: { show: true, path: [[20, 30], [48, 22]], at: 0.5, duration: 1 }
```

### 5.11 Reusable components

```yaml
components:
  lesson-card:
    parameters: [title, description, icon]
    kind: stack
    layout: { direction: vertical, gap: 2 }
    children:
      - { kind: icon, value: "$icon" }
      - { kind: text, emphasis: title, label: "$title" }
      - { kind: text, emphasis: body,  label: "$description" }

annotations:
  - { id: c1, use: lesson-card, pos: [25, 50], with: { title: "Bearings", description: "...", icon: compass } }
```

### 5.12 Chapters

```yaml
chapters:
  - { id: ch_01, title: "What can be done to you", scenes: [sc_01, sc_02, sc_03] }
  - { id: ch_02, title: "What you can recognise",  scenes: [sc_04, sc_05] }
```

### 5.13 Audio beyond narration

Fields already present in the format and already used by the geostory examples; this is about
Motion **mixing** them, not about new syntax.

```yaml
audio:
  - { id: bed, kind: music, src: audio/bed.mp3, at: 0, gain_db: -18, duck: true }
  - { id: sfx_click, kind: effect, src: audio/click.wav, at: 12.4, gain_db: -6 }
```

---

## 6. Phased roadmap (PROPOSED)

Ordered by dependency, then by demand evidence. Each phase ends shippable.

### Phase 1 — Animation foundation  (unblocks 11 categories) — **DONE**

Timeline evaluator · element tweens · easing library · transforms (rotate/scale) · groups ·
`draw` stroke-on · counting values · real exits · focus (highlight/dim) · capability registry.

Why first: categories 2, 3, 4, 5, 6, 10, 11, 14, 15, 18, 21 all list category 1 as a
dependency. Nothing else is worth building before the thing everything needs.

Highest-demand item inside it: `draw` — 224 annotations already ask for it the hard way.

### Phase 2 — Visual and layout foundation

Layout containers (`stack`/`grid`/`row`) · anchors and alignment · aspect-aware canvas (replace
the hard 16:9 lock so 9:16 reflows instead of letterboxing) · geometry primitives (arrow kind,
dash, hatch, gradient, shadow, arc/wedge, rect, bracket) · style tokens · masks and clipping ·
kinetic text (word and line reveal) · connectors.

Highest-demand item: layout — 2,295 hand-aligned coordinates, and it is the top entry on the
lab page's own "Not there at all" list.

### Phase 3 — Canvas camera and scene continuity

Canvas `view` (pan/zoom/rotate) · element tracking · fit-to-content · cinematic easing ·
persistent elements across scenes · richer transitions (push, wipe, iris, match cut, morph) ·
parallax and depth ordering.

This is where "build one diagram and move the camera around it" lands. Phase 1 supplies the
evaluator; phase 2 supplies the composition worth moving over.

### Phase 4 — Storytelling components

Actors (characters, expressions, gestures, actions, speech/thought bubbles, persistence,
props, crowds) · emoji as animatable objects · device and application frames (browser, phone,
desktop, chat, terminal, editor, cursor, keyboard, file explorer, dashboard, network) ·
reusable components, variables and data binding.

Deliberately after 1–3: an actor is a group of shapes with a timeline and a layout. Built
before them, it becomes a bespoke subsystem that cannot be animated or laid out like anything
else.

### Phase 5 — Data and technical visualization

Chart library (axes, scales, legends, stacked, horizontal, scatter, histogram, timeline,
heatmap, gauge, ranking, Sankey, network, tree) with values, axes and labels animating
together · equations and mathematical notation · vectors, angles, dimensions · domain packages
for surveying, CAD, GIS, civil and physics registering into the shared primitives.

### Phase 6 — Production infrastructure

Chapters · nested scenes · multi-track timeline with named events and markers · partial
rendering · render caching · checkpoints and resumable offline renders · frame streaming ·
asset preloading and manifests · full audio mixing (music, SFX, ducking, gain, fades) · synced
captions and word timing · transcript export · additional export formats (GIF, SVG, PNG,
frame sequences) · responsive output · accessibility (reduced motion, captions, transcripts).

### Phase 7 — Advanced

2.5D (perspective, isometric, extrusion, depth sorting, simple lighting) · interactive
documents · additional rendering adapters.

### Running throughout

Capability registry kept current · schema additions per phase · lint rules per feature ·
visual regression fixtures per feature · migration notes · authoring docs regenerated.

---

## 7. Backward compatibility strategy (PROPOSED)

The 20 existing films are the regression suite. They must render byte-identically until a
change is deliberately opted into.

1. **Additive only.** No field renamed or removed. Every proposal in §5 is a new key.
2. **Pin the existing films first.** Before phase 1, render every one of the 20 to a frame
   hash set at several timestamps. Any phase that changes a hash must explain why.
3. **Literal styles keep winning.** `color: "#D9A05B"` resolves exactly as today; tokens are a
   new accepted form, not a replacement. Guards 1,819 annotations.
4. **`animate` with particles stays supported.** `draw` is a clearer way to say what 224
   annotations already say; the old form is not deprecated in the same release.
5. **The 16:9 canvas lock is the one deliberate break.** Aspect-aware layout changes what a
   canvas film looks like at 1:1 and 9:16 — which is the point, since it currently letterboxes
   to 31.6%. Gate it behind an explicit opt-in (`settings.canvas_aspect: responsive`) so
   existing films keep letterboxing until edited.
6. **Unknown fields keep round-tripping.** §1.3 — detection moves to lint, never to the schema.
7. **Version the capability registry** so a document can state the minimum renderer it needs
   and a host can say plainly what it cannot draw.

---

## 8. Testing and visual regression strategy (PROPOSED)

Build on the pattern already in the repo: `scripts/check-placed-labels.mts` drives the **built**
artifact against a recording 2D context with real-enough text metrics, and asserts against
coordinates the renderer actually passed to `fillText`. That approach works without a browser
and should be the backbone.

1. **Pure-function tests** for the timeline evaluator, easing curves, layout resolution and
   style resolution. No canvas needed.
2. **Recording-context tests** for anything that draws: assert the calls made and their
   arguments, as the label check already does.
3. **Fail-first discipline.** Every assertion must be proven to fail when its subject breaks.
   The `kind: image` gap in §1.4 existed precisely because nothing executed that path — a probe
   that cannot fail proves nothing.
4. **Frame hashes** for the 20 existing films at fixed timestamps — the compatibility tripwire
   from §7.2.
5. **Per-feature fixture films**, one per capability, each exercising exactly one thing so a
   regression names itself.
6. **Capability-registry conformance:** assert that every kind, style key, tween property and
   entrance type in the registry has at least one fixture that draws, and that nothing outside
   the registry lints clean. This makes §1.4 structurally impossible to repeat.
7. **Browser-only paths must be made thin.** Keep extracting pure functions out of canvas code
   so they execute under test, rather than stubbing the browser harder.

---

## 9. Feature demonstration documents — plan, and one honest caveat

The brief asks for a collection of new `.ovmotion` demonstration documents as a deliverable of
the audit. There is a real problem with producing them now, and it is worth stating rather
than quietly producing files:

**A demonstration document for unimplemented syntax is not a film — it is a spec fixture, and
it renders as nothing.** Worse, it renders as nothing *silently*, which is the exact failure
mode §1.4 documents. Writing twenty demo films for syntax no renderer honours would add twenty
more instances of the problem this audit is trying to close.

**Proposed instead:** each fixture ships **with** the phase that implements it, in the same
commit, and the capability-registry conformance test in §8.6 enforces that pairing. What the
audit can usefully produce now is the fixture *inventory* — which this document's §5 already
is, in runnable YAML form.

| Phase | Fixture films |
|---|---|
| 1 | `tween-properties`, `draw-stroke-on`, `transform-rotate-scale`, `count-values`, `focus-dim`, `exit-animations`, `groups` |
| 2 | `layout-stack-grid`, `aspect-responsive`, `geometry-primitives`, `style-tokens`, `kinetic-text`, `masks`, `connectors` |
| 3 | `canvas-camera`, `element-tracking`, `scene-persistence`, `transitions-extended` |
| 4 | `actors-basic`, `actors-dialogue`, `device-browser`, `device-phone`, `device-terminal`, `components-reuse` |
| 5 | `charts-library`, `equations`, `vectors-angles`, `surveying-traverse` |
| 6 | `chapters-longform`, `audio-mixing`, `captions-word-timing`, `export-formats` |

---

## 10. Authoring documentation for AI agents (PROPOSED)

The brief is right that this is not optional — AI agents are a primary authoring path, and the
measured evidence shows what happens without it: 2,295 hand-aligned coordinates, 224
particle-count-zero workarounds, and `delay` values hand-computed to 52 seconds.

Four artefacts, generated from the capability registry rather than written by hand so they
cannot drift:

1. **`CAPABILITIES.md`** — the registry rendered: every kind, style key, tween property,
   entrance, easing and layout container this version draws, with a one-line example each.
   The document an agent reads before authoring.
2. **TypeScript definitions + JSON Schema** — already exist for the format; extend per phase.
3. **A `--strict` validate command** — reports declared-but-undrawable with a named lint rule
   and a line number, so an agent gets a correction instead of a silent blank frame.
4. **A scene preview command** — render one scene at one timestamp to a PNG, so an agent can
   inspect its own output and revise the source. This closes the loop the brief asks for.

---

## Summary

- **Verified:** 1 of 24 categories implemented, 12 partial, 11 absent.
- **The one constraint behind most of it:** an element cannot change after it arrives. There is
  no tween mechanism on annotations at all.
- **The clearest evidence of demand:** 224 of 272 animate blocks set `particles: 0` to fake a
  stroke-on; 2,295 point coordinates are hand-aligned; `stagger` is used in 2 of 190 scenes
  and `exit` in 2 of 1,835 annotations.
- **The brief's camera question is answered:** the camera is geographic and these are canvas
  documents, so a canvas camera is a new subsystem, not a wiring job.
- **Themes work.** The theme ask is additive.
- **Build order:** animation foundation → layout and visual foundation → canvas camera →
  actors and device frames → data and technical visualization → production infrastructure →
  2.5D.

Phase 1 is the gate. Everything else in the brief depends on it.
