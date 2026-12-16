# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.7.2] - 2026-12-12

### Fixed

- **0.7.1 shipped a README linking to a file it did not ship.** `files`
  listed `dist/` and `src/` only, so `docs/AUTHORING.md` existed on GitHub
  and nowhere else: anyone installing the package and following the link
  from the README found nothing. The reference is in the tarball now.

### Added

- `npm run check:packed` - asks `npm pack` what the tarball actually
  contains and fails if a path the README promises is missing, or if an
  internal paper is in there that should have stayed in the repo. A promise
  in a README is part of what gets published, and nothing was checking it.
  Proven both ways: drop the reference from `files` and the check fails
  naming it.

## [0.7.1] - 2026-12-12

Documentation, and the reason it was missing.

0.7.0 shipped tweens, `draw`, exits, easings, groups and actors, and the
only documentation in the package was an integration guide that never
mentions any of them. An author with no reference writes what the examples
happen to show, and every example in the wild predates the vocabulary - so
a story written today comes out using nothing newer than 0.4.0: text that
fades in, and nothing else. That is not the author being unimaginative. It
is the only thing the available evidence suggested.

### Added

- **`docs/AUTHORING.md`** - what to put in a document, as opposed to how to
  call the library. Every kind, tween property, easing, entrance, pose,
  expression and facing, the four separate ways to make something move, and
  the traps: draw order is the `annotations` array rather than
  `annotation_ids`; `tween.at` is seconds after the element appears, not
  film time; media draws on top of annotations; type is frame-proportional
  so rendering larger does not make it bigger.

  **Generated from the capability registry**, because a hand-written copy of
  what the renderer can do is a copy that goes stale - which is the exact
  failure being fixed here. `npm run check:docs` fails if the file and the
  registry disagree.

### Fixed

- The capability registry reported `version: "0.6.1"` while the package was
  0.7.0, and shipped that way. It reads package.json now. The one file whose
  whole purpose is refusing to drift from the renderer had drifted from its
  own version number.

## [0.7.0] - 2026-12-12

The first release to carry any of the animation work. npm's latest is 0.4.0,
so everything in 0.5.0, 0.6.0 and 0.6.1 reaches consumers for the first time
here: tweens, stroke-on `draw`, exits, easings, groups, actors, and the
capability registry.

### Verified before release

Every one of the 20 existing films was rendered under 0.4.0 and under this
build and compared call for call. **All 20 are identical.** The only two
documents that draw differently are the two that use the new vocabulary. The
upgrade is additive: no existing story changes, and none of them has to be
touched.

### Added

- **A `pos` tween moves a line or a polygon**, not only a point. `base.pos`
  was only ever set for Point geometry, so the evaluator — correctly refusing
  to move from a value it did not have — skipped the track entirely. A box
  with a `pos` tween sat still while its label slid away, silently. A shape's
  base position is now the mean of its coordinates, and the whole shape
  shifts by the difference, so it stays rigid and `pos` keeps one meaning
  across every kind: where the element is.

  A closed ring repeats its first coordinate as its last; that vertex is no
  longer counted twice, which would otherwise drag the mean towards whichever
  corner the author happened to start drawing from.

### Changed

- `the-day-the-routine-disappeared` draws differently, in one place: the pair
  of shoes in scene 6 has always carried a `pos` tween and has never moved.
  It moves now. This is the only pre-existing annotation in any of the 24
  tracked documents affected by the change above.

## [0.6.1] - 2026-11-30

Four faults found by watching the film rather than reading the code.

### Fixed

- **Everyone was walking a quarter of their height above the ground.** The
  legs were too short to reach: `legLength` 0.23 from a hip at 0.545 put a
  standing figure's heels at 0.775 of its own height, and the poses that fold
  the legs stopped higher still. A leg now spans hip to heel, and every pose
  is additionally *grounded* — the lowest point the figure actually reaches is
  found and the whole figure shifted so it lands on the base. Nobody can hover
  after that, in any pose, including poses added later.
- **The chair hung in mid-air.** Same cause, plus a seat built from the
  ungrounded hip. It is built from the settled hip now and its front leg runs
  all the way to the floor.
- **A face in profile read as a cyclops** — the same circle as the front view
  with one eye on it. A side view is now a traced outline: brow, nose,
  under-nose, lip, chin, jaw. The eye moved forward to just behind the brow,
  the mouth onto the front of the face under the nose, and the ear back onto
  the skull where it stops looking like a second eye.
- **The car changed between shots.** There were three different vehicles. There
  is now one car, defined once as a unit shape and placed at two distances —
  a wide shot for the driver alone and a close one for the ride with
  passengers. It is drawn in three pieces, cabin then people then doors, so
  the occupants sit *inside* it instead of on the roof.

### Internal

- Six new assertions pin all of it: every pose standing on the base across all
  three facings, a chair's legs reaching the floor, the chair sitting behind
  its occupant, a profile's nose standing out past the skull, a front view
  having no profile outline, and the ear sitting behind the eye.

## [0.6.0] - 2026-11-30

People, and a film made of them.

The phase-1 roadmap is paused here in favour of an actual production: *The Day
the Routine Disappeared*, a 2 minute 28 second narrated film rendered end to
end through this renderer. A film is a better acceptance test than another
phase report, because it fails in ways a unit test cannot — a figure that
stands on a car roof, a label that arrives before the line it names, an export
that quietly drops its last six seconds.

### Added

- **`kind: "actor"`** — a person, computed rather than drawn. Eight poses
  (`stand`, `slump`, `walk`, `sit`, `drive`, `reach`, `lean`, `turn`), four
  expressions, three facings, a palette, and a `poses` timeline whose steps
  carry forward what they do not change — so an author can turn a figure
  without restating its pose.

  **The proportions are the character.** Every measurement is a fraction of
  height, and a pose moves joints without ever changing a limb's length. That
  is asserted, not hoped for: all eight poses are checked to have identical
  limb lengths to the last decimal, because a man whose arms are shorter when
  he sits is a different man.

  No image assets, no sprites, no per-pose illustrations. `actor.ts` is pure —
  a pose goes in and shapes come out in the figure's own space — and
  `draw-actor.ts` places those through the **same injected `place(x, y)`**
  every other annotation uses. There is no second implementation for the
  player to drift from.
- **`pivot` on any annotation**, already used by `rotate`/`scale`, now also
  read for actors.
- **Lint rules** for the new vocabulary: `unknown-pose`, `unknown-facing`,
  `unknown-expression`, `actor-needs-a-point`, `actor-height`,
  `poses-not-a-list`, `pose-step-malformed`, `pose-step-changes-nothing`,
  `poses-on-a-non-actor`. A misspelled pose silently stands still, which looks
  like the renderer ignoring the document — because it is.
- **An offline render pipeline**, in `scripts/`: `render-film.mjs` draws each
  frame through `renderFrame` into an SVG stand-in for a canvas,
  `rasterise_frames.py` turns those into PNGs in parallel,
  `narrate-film.mjs` speaks each scene's narration and reports any scene too
  short to hold its own line, and `encode-film.mjs` mixes the tracks at their
  scenes' start times and encodes. 3,552 frames render in 9.5 seconds and
  rasterise in 53.

### Fixed

- **Actors ignored their `pos` tween.** `drawActor` read the raw geometry, so a
  document that said Eli had walked to the car left him standing in the office
  doorway for a whole scene. The tweened position is passed in now.
- **The export dropped the end of the film.** `-shortest` trimmed the video to
  the last spoken word, losing the final six seconds — the whole ending. The
  mixed audio is padded with silence so the picture is the shorter stream.

## [0.5.0] - 2026-11-29

Elements can change after they arrive. Until now an entrance was the only
thing that happened to an annotation: it faded or slid in, and then it was
frozen for the rest of its window. The only property this renderer
interpolated over time was the geographic camera — and a canvas document has
no camera, so in practice nothing moved at all.

The twenty Motion films showed what that cost. **224 of their 272 `animate`
blocks set `particles: 0`**: they declare a whole particle flow purely to
borrow its draw-in, then switch the particles off.

### Added

- **`tween`** — a list of property tracks on any annotation. All nine
  properties are applied: `pos`, `radius`, `opacity`, `color`, `weight`,
  `fill_opacity`, `rotate`, `scale` and `value`. Each takes `from` (optional —
  it defaults to whatever the element already is), `to`, `at`, `duration`,
  `easing` and `repeat: { count, alternate }`. A `pos` tween moves the label
  with the element. A `radius` tween is read in the units the element
  declared, metres or percent, so the same track means the same thing on a
  map and on a frame.
- **`rotate` and `scale`**, with **`pivot`**. `rotate` is in degrees, because
  nobody writes a storyboard in radians. Both turn about the mean of the
  element's own vertices — not its bounding-box centre, which drifts away
  from the shape on anything asymmetric — unless `pivot: [x, y]` says
  otherwise. They compose: pivot, turn, grow. A label follows a transformed
  shape but is never itself rotated, because words past 90 degrees cannot be
  read. An element scaled to zero or below is skipped rather than handed a
  singular matrix.
- **`value`** — a counter. `label: "{value} years"` with a `value` track
  replaces the slot with the reading. The precision follows what the
  *document* wrote, so a track running to `41` counts in whole numbers and
  one running to `2.5` counts to one decimal — interpolating and printing the
  raw float would put "17.436666666666667 years" on the frame. Grouping is
  written out rather than left to `toLocaleString`, so the same document does
  not render "1,800" in one browser and "1.800" in another. A typewriter
  reveals the counted text, not the template.
- **`draw`** — a path that strokes itself on, with no particle flow: `draw:
  2`, `draw: true`, or `{ at, duration, easing }`. A polygon's fill arrives
  with its outline and the outline closes only once finished. `animate` is
  untouched and still supported; this is the plain way to say the plain
  thing.
- **Six easing curves** — `linear`, `ease-in`, `ease-out`, `ease-in-out`,
  `spring` and `bounce`, shared by `enter`, `exit`, `tween` and `draw`.
  `ease-out` and `ease-in-out` are the curves that were already in the
  renderer, transcribed unchanged, and they remain the defaults — so an
  arrival that names no curve is pixel-identical to before.
- **`shrink`** as an entrance and an exit type. On the way out it collapses
  to nothing and deliberately does *not* also fade: a thing getting smaller
  and a thing getting fainter read as different events, and doing both leaves
  a ghost at a tenth of its size that looks like a rendering fault. On the
  way in it is a grow into place. It composes with a `scale` tween rather
  than overriding it.
- **`groups`** — several elements turning, growing or moving together about
  one shared point. `{ id, members, tween, pivot? }`, where the pivot
  defaults to the mean of every vertex the members have between them.

  That shared pivot is the whole reason groups exist: rotating four elements
  each about its own centre spins them in place, and rotating them about a
  common centre swings them round each other. The second is what a group
  means, and it is the only part an author cannot already write by hand
  without averaging coordinates by eye.

  It adds no drawing path. A group compiles down to a `tween` and a `pivot` on
  each member — a pure function over the document, testable without a canvas,
  and every host that already reads `tween` gets groups without implementing
  them. The member's own tracks are appended *after* the group's, so where
  both name the same property the member wins and one element can be pulled
  out of the move. Two groups claiming one element apply both, in document
  order. A member's own `pivot` survives.
- **`scenes[].focus`** — a scene narrowing attention: a list of
  `{ at, emphasize, dim }` moments, each taking effect at its `at` and holding
  until the next, so a scene reads as a sequence of attentions rather than a
  set of windows. An empty `emphasize` hands the floor back. One scene of
  `the-execution-layer` holds 124 text elements, every one at full strength
  from the moment it arrives, because there was no way to say "these two, and
  quieten the rest" — the most common move in explainer film and the format
  could not express it.

  It belongs to the scene, not the element: the same element is the subject at
  one moment and background at the next, which it cannot be if the emphasis is
  written on the element. All three passes obey it, the flow layer included —
  without that, dimming a scene would quieten the static elements and leave
  the moving one shouting, which is the reverse of what an author means.
  Only the scene actually on screen dims, so an element whose window spans
  several scenes is dimmed by the one showing it rather than by all of them.
- **A capability registry** (`CAPABILITIES`) — one list per vocabulary, each
  entry saying whether this version puts it on a canvas. The format requires
  unknown fields to round-trip, so the schema cannot be the thing that
  rejects an undrawable feature; this is. `kind: "image"` is recorded as not
  drawn. The registry is checked against the renderer in both directions, so
  it cannot claim a capability that does nothing or deny one that works.
- **Lint rules** sourced from that registry: `kind-not-drawn`,
  `unknown-tween-property`, `tween-not-drawn`, `unknown-easing`,
  `tween-malformed`, `tween-no-property`, `tween-no-target`,
  `tween-not-a-list`, `tween-zero-duration`, `draw-with-animate`,
  `draw-needs-a-path`, `focus-outside-scene`, `focus-dim-out-of-range`,
  `focus-after-the-scene`, `focus-not-a-list`, `focus-malformed`,
  `focus-emphasize-not-a-list`, `focus-emphasizes-nothing`,
  `focus-dims-nothing`, `groups-not-a-list`, `group-malformed`,
  `group-no-members`, `group-no-tween`, `group-member-missing`,
  `group-mixed-spaces`. A document asking for something this renderer will
  not draw is now told, rather than left with a blank frame.
  `group-mixed-spaces` is an error: members addressed in degrees and members
  addressed in percentages-of-frame cannot be averaged, so a pivot computed
  across both lands somewhere neither of them is.
  `focus-outside-scene` is an error for a reason worth stating: emphasising
  an id that is not in the scene lights nothing and dims everything that
  *is*, so the mistake makes the whole scene quiet rather than one thing
  loud.
- **`examples/tween-and-draw.ov`** — the feature fixture, one scene per
  capability. It ships in this commit rather than ahead of it, because a
  demonstration document for syntax no renderer honours renders as nothing.

### Fixed

- `kind: "image"` was listed among the kinds this renderer draws, under a
  comment saying so, and nothing drew it. It validated, linted clean and
  rendered nothing. It is now reported as `kind-not-drawn`, an error, naming
  the `media` registry as the path that works.
- **`enter.easing` and `exit.easing` were being read by the linter and
  ignored by the renderer.** `stepOf` dropped the field, so an author who
  named a curve on an arrival got the default and a lint pass that said the
  document was fine. A linter approving a field the renderer ignores is worse
  than no linter, because it tells the author the thing works. Both halves
  honour it now.
- The capability registry listed seven entrance types and **nothing executed
  any of them** — the same shape as the `image` bug, in a vocabulary nobody
  had got round to checking. Every entry is now run, and each must produce an
  effect distinguishable from a plain fade.

### Corrected

- An earlier draft of `docs/motion-expansion-audit.md` said `exit` is used
  twice in 1,835 annotations "because fade is all there is." That was wrong:
  `exit` has always run through the same `offsetFor` as `enter`, so `rise`,
  `fall`, `left` and `right` all worked as exits. The accurate reading is that
  both uses happen to be fades — an adoption fact, not a capability gap — and
  it changes what was worth building here: `shrink`, which needed new
  machinery, rather than the directional exits, which did not.

### Changed

- `easeOut` and `easeInOut` were written out three times, in `entrance.ts`,
  `flow.ts` and `raster.ts`. They are one shared implementation now. The
  formulas are unchanged and the film regression check proves it: all twenty
  films draw call-for-call identically.

### Internal

- **`scripts/check-film-regression.mts`** — records every drawing call for
  all twenty films plus this repo's fixtures, three samples inside every
  scene, and hashes the trace. Any change to an existing film's output fails
  with the film named. A fixture that draws the same thing at every sample
  fails too: it would keep passing while the feature it protects rotted.
  `MOTION_DIST` points it at another build, which is how the claim above is
  established — the baseline was recorded from the compiled renderer at
  `65f88c7` and the current one compared against it, rather than against a
  snapshot written after the changes.
- `npm run check` builds before testing. It ran `tsc --noEmit` first, which
  never writes `dist`, so for a while the whole suite was passing against a
  stale build — including a capability check comparing a registry against a
  linter that reads the same registry. Both are fixed.

## [0.2.0] - 2026-11-03

Seven themes instead of three, and a typeface per role rather than one for
the whole document.

### Added

- Four presets, chosen by subject rather than by surface: `rose` for
  relationships and psychology, `forest` for nature and ecology, `arctic`
  for clinical and research work, `mono` for a technical explainer that
  should carry no mood. With `midnight`, `paper` and `editorial` that is
  seven.
- `theme.fonts` — a stack per role: `display`, `title`, `body`, `caption`.
  The same four words `theme.scale` and `emphasis` already use, so an
  annotation marked `emphasis: display` takes the display size and the
  display face without saying anything else. Any role a theme omits falls
  back to `theme.font`.
- `theme.webfonts` — the families a host must load before the document will
  render as written, and `webfontsOf(doc)` to read them. Preset stacks are
  all system faces, so nothing here needs a network unless a document asks
  for one.
- `theme.slab` and `theme.slabInk` — the caption slab and the words on it.
  Every preset leaves them dark, including the two light ones. That looks
  wrong written down and is right on the screen: a cream slab on a cream page
  has no edge, so the caption stops reading as a panel and runs into whatever
  is behind it. Reversed out it is obviously a caption. They are tokens so a
  document that knows its own background can decide otherwise.
- `fontFor`, `firstFamily`, `missingFonts`, `roleOf`, `FONT_ROLES`,
  `PRESET_NAMES`, `PRESET_NOTES`, `SYSTEM_STACKS`.
- Four lint rules: `unknown-theme-preset`, `unknown-font-role`,
  `webfont-not-declared`, `webfont-unused`.

### Fixed

- The caption slab was hardcoded sans, so a `paper` document set in Georgia
  put its captions in a sans-serif. It now takes the caption face. That is
  the only visible change to the documents already published.
- The scale bar was hardcoded sans for the same reason, and now takes the
  caption face.
- A callout with a leader measured its own label in the default sans at body
  size to decide whether to flip away from the frame edge, however it was
  actually going to be drawn. A Georgia display label came out about a third
  narrower than it renders and stayed pointing off the frame. No document in
  the reference set carries both a leader and an emphasis, so nothing
  published changes; the next one would have.

### Why fonts are declared rather than detected

A canvas cannot wait for a typeface it was not told about. Ask for Caveat
before it is loaded and the frame is drawn in something else, with no error,
no warning and nothing wrong with the file — the one typographic failure
that leaves no trace in the output. So `webfonts` is explicit, the linter
reports a face that is named but not declared, and `missingFonts` reports
one that was declared but has not arrived. Loading them is the host's
business, because choosing a font provider is not a rendering decision.

## [0.1.0] - 2026-11-02

First release. Extracted from the reference renderer, where it had been
working for some time and reachable by nobody.

### Added

- `renderFrame` — a document and a time in, a drawn canvas out. The function
  most hosts want.
- `exportVideo`, `canExport`, `fileNameFor` — a run of frames into an MP4.
  Needs WebCodecs and the optional `mediabunny` peer, which stays a dynamic
  import so a host that only wants frames does not pull in a video encoder.
- `drawAnnotations`, `drawFlow`, `drawChart`, `chromeLayout` and the rest of
  the drawing layer, for a host that owns its own frame loop.
- `sceneWindows`, `totalDuration`, `sceneAt`, `cameraFor` and the timing
  layer; `canvasProjector`, `canvasBox`, `canvasRadius` and the space layer;
  `flowAt`, `entranceAt`, `themeOf`. All pure.
- `lintGeoStory` and `sortFindings` — the faults a document can have while
  parsing and validating perfectly. Pure, so it runs in CI without a display.

### Why this is a package and not a folder

The format has been published for a while: `@openverb/geostory` parses,
validates and serialises `.ov`. Nothing in it draws. So a reader could get a
document, confirm it was well-formed, and then have no way to see it, because
the only renderer lived inside one website.

That is the whole distance between a format and a demo. A document that only
its author can render is a file, not an artifact.

### What is not in here

Three modules stayed behind in the application they came from, because they
are application concerns rather than rendering: a React hook for speaking a
document's narration, the illustrator's prompt suggestions, and a browser zip
writer for taking generated pictures away. None of them are needed to draw a
frame.

### On the extraction

The fifteen modules moved byte-identical, verified by diff, so behaviour could
not change by construction — the only real risk was wiring. That was checked
by capturing every draw call the renderer makes for five documents at three
times each, switching the application over, and capturing again: 15 of 15
frames identical, including two geographic documents that exercise the camera
and basemap paths this package also owns.
