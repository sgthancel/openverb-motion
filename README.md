# OpenVerb Motion

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Renders OpenVerb `.ov` documents to frames and video.

> **The format says what happens. This draws it.**

![An .ov playing in this README](docs/demo.svg)

That is not a GIF, a video, or a screen recording. It is an SVG generated
from [`examples/tween-and-draw.ov`](examples/tween-and-draw.ov) — a text file
in this repository — and it plays here because GitHub serves SVG without
modifying it. No script, nothing fetched.

Rendered with:

```bash
npx @openverb/motion render examples/tween-and-draw.ov docs/demo.svg \
  --fps 5 --width 800
```

All twelve scenes, 90 seconds, 2.7 MB. That size is the honest cost of the
approach: a flipbook grows with how much the drawing changes, and this clip
holds 3,709 distinct elements across its scenes. Halving the canvas and
dropping a frame per second saves about 20% — the bytes are in how much
different stuff there is to draw, not in coordinate precision. Ten seconds of
it came to 377 KB.

It plays on npm too. npmjs.com rewrites a relative README image to the
repository's raw URL and serves it unproxied, so the same file animates on
the package page without a second copy to keep in step.

There is no audio, and there cannot be: an SVG referenced by `<img>` runs in
the browser's secure static mode, where media never plays. That costs less
than it sounds — a `<video>` in a README cannot autoplay with sound either,
so a reader scrolling past gets silence from both. The difference is this one
is already playing.


## Put one in your own README

Three steps, no build service and nothing to host.

```bash
npx @openverb/motion render story.ov docs/demo.svg --fps 5 --width 800
```

Commit `docs/demo.svg`, then reference it with a relative path:

```markdown
![a story](docs/demo.svg)
```

That is the whole thing. GitHub serves the SVG unmodified, so it plays in the
README; npm resolves the relative path against your repository and it plays
there too. Because the source is a text file, a pull request that edits the
story shows up as a diff rather than as a new binary.

Worth knowing before you commit one:

- **It is a flipbook.** Size grows with how much the drawing changes, not
  with how long it runs. Render a short clip first with `--to 10` and look at
  what it weighs.
- **`--fps` is the main dial.** 5 is comfortable for diagrams. Resolution
  matters less than you would think, because the bytes are in distinct
  elements rather than coordinate precision.
- **Fonts are the reader's.** Under GitHub's content policy no webfont can
  load, so the text renders in whatever sans-serif the reader has.

## What this is

[`@openverb/geostory`](https://www.npmjs.com/package/@openverb/geostory) owns
the `.ov` format: parsing, validating, serialising, the schema. It does not
draw anything.

This package is the other half. Give it a parsed document and a time in
seconds and it hands back a drawn canvas. Give it a document and a frame rate
and it hands back an MP4.

Nothing here parses. That split is the point — a host can adopt the format
without adopting a renderer, or write its own renderer and still read
everybody's documents.

## Motion is not a second format

A document whose annotations are addressed in canvas space, with no basemap,
is still a GeoStory document and still says `profile: geostory`.

"Motion" is what you get when the geography is absent: the same renderer and
the same primitives, pointed at a frame instead of at the ground. A line is a
line whether it is a river or a signal from a satellite. That is why this
package depends on the format package rather than forking it.

## Writing a story

This README is about calling the library. **[docs/AUTHORING.md](docs/AUTHORING.md)
is about writing the document** — every kind, tween property, easing,
entrance, pose and expression this renderer draws, and the four separate
ways to make something move.

Read it before writing a `.ov` by hand or having an agent write one. The
example documents in the wild predate most of the animation vocabulary, so
pattern-matching on them produces a story that stands still: text that fades
in, and nothing else. `tween`, `draw`, `flow`, exits and actors are all
there, and none of them appear in a document copied from a 0.4.0-era
example.

That reference is **generated from the capability registry**, so it cannot
drift from what the renderer actually does. `npm run check` fails if it has.

## Install

```bash
npm install @openverb/motion @openverb/geostory
```

`exportVideo` additionally needs [mediabunny](https://www.npmjs.com/package/mediabunny),
which is an optional peer so that a host only wanting frames does not pull in
a video encoder:

```bash
npm install mediabunny
```

## Drawing a frame

```js
import { parseGeoStory } from "@openverb/geostory"
import { renderFrame, totalDuration } from "@openverb/motion"

const doc = parseGeoStory(await (await fetch("/story.ov")).text())

const canvas = await renderFrame({
  doc,
  seconds: 12,
  width: 1920,
  height: 1080,
  tiles: new Map(),   // basemap sources, empty for a document with no map
  chrome: true,       // the player's header, footer and caption band
  captions: false,
})
```

`totalDuration(doc)` tells you how long the document runs, including an audio
bed that outlasts the last scene.

## Making a video

```js
import { canExport, exportVideo, fileNameFor } from "@openverb/motion"

if (canExport()) {
  const file = await exportVideo({ doc, width: 1920, height: 1080, fps: 30 })
  // ... save it as fileNameFor(doc)
}
```

Ask `canExport()` before you offer the button. WebCodecs is not everywhere,
and an export that fails after ninety seconds of rendering is worse than one
that was never offered.

## Checking a document before you draw it

```js
import { lintGeoStory, sortFindings } from "@openverb/motion"

for (const f of sortFindings(lintGeoStory(doc))) {
  console.log(`${f.severity} ${f.rule} [${f.where}] ${f.message}`)
}
```

Every rule exists because the fault it catches was shipped at least once and
found by instrumenting a canvas rather than by reading. It catches an
`animate` block on geometry that is not a LineString — drawn by neither
renderer, so it silently disappears; an annotation on screen in scenes it does
not declare, because a window runs from its first scene to its last
continuously; an `enter` on an animated line, which is ignored entirely; a
coordinate pair written into `at`, which is seconds; and the typos a format
that preserves unknown fields will otherwise keep in silence.

This half is pure, so it runs in CI without a display.

## Themes and fonts

A document declares `theme:` at the root. It can name a preset, override
single values, or both; anything it does not mention keeps the default, so a
document with no theme block renders as it always did.

```yaml
theme:
  preset: rose
  fonts:
    display: '"Playfair Display", Georgia, serif'
    body: 'Inter, system-ui, sans-serif'
  webfonts: ["Playfair Display", "Inter"]
  scale:
    display: 3.2
```

Seven presets, chosen by subject rather than by surface: `midnight`, `paper`,
`editorial`, `rose`, `forest`, `arctic`, `mono`. `PRESET_NOTES` has a line
each, for a host building a picker.

`fonts` names a stack per role, and the roles are the same four words `scale`
and `emphasis` use — `display`, `title`, `body`, `caption` — so an annotation
marked `emphasis: display` takes the display size and the display face without
being told twice. A role a theme leaves out falls back to `font`.

**A canvas cannot wait for a typeface it was not told about.** Ask for a face
the browser has not loaded and the frame is drawn in a substitute, with no
error and nothing wrong with the file. Every preset stack is therefore a
system face. A document that wants Caveat or Playfair Display lists it in
`webfonts`; `webfontsOf(doc)` is what a host reads to know what to fetch, and
`missingFonts(theme)` is how it checks afterwards that the fetch worked.
Naming a non-system face without declaring it is a lint finding rather than a
surprise in a finished render.

Loading is the host's business, because choosing a font provider is not a
rendering decision.

## What needs a browser

| Module | Needs |
| --- | --- |
| `timeline`, `space`, `flow`, `entrance`, `theme`, `lint` | nothing — pure |
| `missingFonts` | `document.fonts`; returns `[]` without one |
| `draw-*`, `chrome` | a `CanvasRenderingContext2D` |
| `raster` | a canvas, and `Image` for basemap tiles |
| `export-video` | WebCodecs, plus the optional `mediabunny` peer |

## Canvas space

Canvas percentages are read against the 16:9 rectangle a document was authored
for, centred in whatever frame it is given, with the leftover width as margin.

That is not a style choice. A percentage is only meaningful against a shape,
and reading x against a wide band while a circle's radius is measured against
the short side makes a document disagree with its own geometry: an Earth drawn
round comes out an oval, and meridians computed from a sphere hang outside the
globe they were projected from. `canvasBox(frame)` is the rectangle, if a host
needs to place its own furniture around it.

## Part of the OpenVerb ecosystem

| Package | What it does |
| --- | --- |
| [`openverb`](https://www.npmjs.com/package/openverb) | Core framework — load and validate verb libraries |
| [`@openverb/stdlib`](https://www.npmjs.com/package/@openverb/stdlib) | Standard verbs for common UI operations |
| [`@openverb/geostory`](https://www.npmjs.com/package/@openverb/geostory) | The `.ov` format — parse, validate, serialise |
| `@openverb/motion` | This package — draw it |

## License

[MIT](LICENSE)
