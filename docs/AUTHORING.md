<!--
  GENERATED FILE - do not edit by hand.

  The vocabulary below is written out of the capability registry by
  scripts/build-authoring-reference.mts. Edit src/capabilities.ts (for what
  exists) or that script (for the prose), then run:

      npm run docs:authoring

  `npm run check` fails if this file and the registry disagree.
-->

# Writing a .ov story

For **@openverb/motion 0.8.0**. This is the authoring reference: what
you may put in a document and what this renderer will draw. The
[README](../README.md) is the other half — how to install the package and
call it.

If you are an agent writing a story, read this first. The example documents
in the wild are older than the renderer, and copying them will give you a
story that stands still.

## The one rule

A document has to play from its own declarative data. Narration is text, not
an audio file. Places are committed at authoring time, not geocoded on
playback. A picture travels in the document or the scene survives without it.
If a story needs something fetched before it can mean anything, it is not a
story yet.

## Shape

```yaml
name: my-story
version: 1.0.0
profile: geostory

settings:
  default_space: canvas     # percentages of a 16:9 frame; the alternative is geo (degrees)

theme:
  preset: midnight
  scale: { display: 3.6, title: 2.3, body: 1.5, caption: 1.1 }

annotations:                # every element, drawn in THIS order
  - id: a1
    kind: text
    label: "Hello"
    pos: [50, 40]

scenes:                     # what is on screen, and for how long
  - id: sc01
    sequence: 1
    title: "Opening"
    timing: { mode: fixed, intended: 20 }
    annotation_ids: [a1]
    content:
      caption: "A line under the picture."
      narration: >-
        What the voice says. Scene length can be derived from this.
```

Two things that surprise people:

- **Draw order is the order of the `annotations` array**, not the order of
  `annotation_ids`. A scene chooses *what* is on screen; the array decides
  what is on top.
- **`tween.at` and `enter.delay` are seconds after the element appears**,
  not seconds into the film.

## Kinds

`text` · `line` · `polygon` · `marker` · `circle` · `chart` · `actor`

> **`image` is declared but not drawn.** This renderer does not draw an image annotation. Attach the picture through the document's `media` registry with `media_ids` on a scene, which is drawn.

*7 kinds this renderer draws.*


`text`, `marker` and `circle` take `pos: [x, y]`. `line` and
`polygon` take a GeoJSON `geometry`. An `actor` takes a `Point`
geometry, a `height`, and a pose.

## Making something move

Four separate mechanisms. Most bland stories use only the first.

### 1. Entrances and exits

```yaml
enter: { type: rise, delay: 2, duration: 1.2, easing: ease-out }
exit:  { type: fade, duration: 0.8 }
```

`fade` · `rise` · `fall` · `left` · `right` · `typewriter` · `shrink`

*7 entrances this renderer draws.*


### 2. Tweens — a property changing over time

```yaml
tween:
  - property: pos
    to: [70, 40]
    at: 3              # seconds after the element appears
    duration: 2
    easing: ease-in-out
    repeat: { count: 4, alternate: true }
```

`pos` · `radius` · `opacity` · `color` · `weight` · `fill_opacity` · `rotate` · `scale` · `value`

*9 properties this renderer draws.*


`pos` moves a point to a coordinate; on a `line` or `polygon` it moves
the whole shape so its middle lands there. A tween with no `from` starts
from the element's own declared value — so an element needs to *have* that
value for the tween to do anything.

### 3. `draw` — a line that strokes itself on

```yaml
draw: { at: 1, duration: 1.4, easing: ease-in-out }
```

This is what most hand-made stories are faking with a fade. A line, a
polygon outline or an arrow that draws itself reads as *construction*; a line
that fades in reads as a slide.

### 4. `flow` — something travelling along a path

Direction, speed, particles, glow — something travelling *along* the line.
For a head that sits at the end of it, see `arrow` below; the two are
different claims and a diagram often wants both.

### Easings

`linear` · `ease-in` · `ease-out` · `ease-in-out` · `spring` · `bounce`

*6 easings this renderer draws.*


Shared by `enter`, `exit`, `tween` and `draw` — one vocabulary, not
four.

## Style

`color` · `fill_color` · `fill_opacity` · `weight` · `dash`

*5 style properties this renderer draws.*


`dash` takes a pattern, in the same notional pixels as `weight`, scaled
with the frame: `dash: [10, 7]` is ten on, seven off. A survey plan tells
an easement from a boundary by dash alone, and so does a plan of a thing
that does not exist yet — proposed, demolished, hidden.

```yaml
- id: easement
  kind: line
  style: { color: "#58C7F0", weight: 2, dash: [10, 7] }
```

## Arrowheads

`start` · `end` · `both`

*3 arrow placements this renderer draws.*


`arrow` is not style: it changes what is on the end of the path. It goes
on the annotation, beside `kind`.

```yaml
- id: flows_into
  kind: line
  arrow: end                       # or start, or both
  draw: { at: 0.5, duration: 2 }
```

Two things worth knowing. On a line with `draw`, the head rides the drawn
tip rather than waiting at the destination, so the line looks like it is
going somewhere; a `start` head waits for the line to arrive, because an
arrow planted in empty space points at nothing. And a closed polygon
declines a head altogether — a ring has no end to point from.

## Actors

A figure built from shapes, not an image.

```yaml
- id: a_person
  kind: actor
  height: 22                       # percent of frame height
  facing: right
  pose: stand
  expression: neutral
  geometry: { type: Point, coordinates: [20, 78] }
  palette: { skin: "#C98A5E", hair: "#241A14", top: "#F0A830" }
  poses:                           # and it can change pose over time
    - { at: 0, pose: stand }
    - { at: 5, pose: walk, facing: right }
```

**Poses** — `stand` · `slump` · `walk` · `sit` · `drive` · `reach` · `lean` · `turn`

*8 poses this renderer draws.*

**Expressions** — `neutral` · `tired` · `happy` · `thinking`

*4 expressions this renderer draws.*

**Facings** — `front` · `left` · `right`

*3 facings this renderer draws.*


The figure is grounded: whatever pose it takes, its lowest point lands on
the base of its own height. You cannot leave one hovering.

## Pictures

Through the `media` registry, not a `kind: image` annotation.

```yaml
media:
  - id: shot_one
    kind: image
    src: "data:image/jpeg;base64,..."    # or a URL
    placement: full                       # or a corner
    fit: contain                          # or cover, or panel
scenes:
  - id: sc09
    media_ids: [shot_one]                 # the scene supplies the window
```

Prefer a data URI: the document then stands up on its own, which is the one
rule. Give the window to the scene rather than writing absolute seconds —
seconds stop being true the moment a scene is inserted above them.

**Media draws on top of annotations.** A `full` picture covers anything
underneath it, so put the words in the scene's `caption`, which draws after.

## Type size

Type is sized `15 × (height / 1080)` — the same proportion at 720p, 1080p
and 4K. **Rendering larger does not make text bigger.** If it reads small,
raise `theme.scale`; the default is `{ display: 2.4, title: 1.6, body: 1,
caption: 0.78 }`, which is modest for anything watched at a distance.

Keep annotations above about `y: 80`. The caption slab owns the bottom of
the frame and draws after everything else.

## Before you ship it

```bash
npm run check          # the whole suite
```

The linter reports anything declared-but-undrawable by name, so a document
that uses a word this renderer does not draw says so rather than rendering
a hole.

## If something draws nothing

In order of likelihood:

1. The annotation is not in any scene's `annotation_ids`.
2. A `tween` has no `from` and the element has no declared value for that
   property, so there is nothing to move from.
3. The element is behind a `full` media picture.
4. It is a `kind` this renderer does not draw — see the table above.
