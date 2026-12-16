# An animation that lives in the repo

![demo](demo.svg)

That is not a GIF and not a video. It is an SVG generated from
[`demo.ov`](demo.ov) — a text file in this repository — and it plays in the
README because GitHub serves SVG through its image proxy without touching it.

Change a caption in `demo.ov`, open a pull request, and the diff shows what
changed in the animation. That is the part a screen recording cannot do.

## How it renders

`.github/workflows/render-ov.yml` runs on any push that touches a `.ov` file,
re-renders `demo.svg`, and commits it back if a frame actually changed.

The exporter is vendored into `tools/` rather than called out of
`node_modules`. `@openverb/motion` ships `dist/` and `src/` but not
`scripts/`, so the exporter is not in the npm tarball - the compiled renderer
is. The script is carried here and pointed at the installed `dist` with
`MOTION_DIST`, so the published renderer still does every bit of the drawing.

**The animation below is already rendered.** Nothing needs to run for it to
play; the workflow only matters once you edit `demo.ov`.

## Why it is allowed to animate

GitHub's camo proxy returns the SVG unmodified under this header:

```
Content-Security-Policy: default-src 'none'; img-src data:; style-src 'unsafe-inline'
```

So the exporter stays inside it:

| | |
|---|---|
| SMIL `<animate>` | ✅ used for the frame timing |
| inline `<style>` | ✅ allowed, not needed |
| `<script>` | ❌ never emitted |
| external fonts, tiles, images | ❌ never referenced |

Nothing is fetched when the README loads.

## Size

Every frame is drawn by the same renderer the real player uses, so there is no
second implementation to drift. A flipbook of 80 frames would be 1.4 MB, but
93% of the elements across a clip are byte-identical to one already drawn, so
each distinct element is emitted once in `<defs>` and referenced with `<use>`:

```
7318 element slots, 483 distinct (93% reused)
0.38 MB  (1.43 MB of raw frames, 74% smaller)
```

## Known edge

Text is emitted as `<text>` with a font family. Under `default-src 'none'` no
webfont can load, so a generic family falls back to whatever the reader has
installed. Convert text to paths before relying on a particular typeface.
