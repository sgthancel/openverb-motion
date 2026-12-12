/**
 * Render an .ov document to frames, without a browser.
 *
 * `renderFrame` wants a canvas. In a browser it gets one; here it gets the
 * SVG stand-in from `svg-canvas.mjs`, which records what it was asked to draw
 * and hands back an SVG document. A companion Python step rasterises those,
 * and ffmpeg encodes them.
 *
 * THIS IS THE SAME RENDERER THE PLAYER USES. Not a second implementation of
 * the film, not a preview, not an approximation - `renderFrame` from the
 * published package, called with the same document. That is the only way to
 * be sure that what a viewer sees in the player is what comes out of the
 * export, which has not always been true of this project and is the one thing
 * the brief for this film was most insistent about.
 *
 *   node scripts/render-film.mjs <document.ov> <outDir> [--fps 24] [--at 12.5]
 *                                [--width 1920] [--height 1080] [--no-chrome]
 */
import { createRequire } from "node:module"
import { mkdirSync, writeFileSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { svgCanvas } from "./svg-canvas.mjs"
import { installImage } from "./node-image.mjs"

const require_ = createRequire(import.meta.url)
const { renderFrame } = require_("../dist/raster.js")
const { totalDuration } = require_("../dist/timeline.js")
const { themeOf } = require_("../dist/theme.js")
const yaml = require_("js-yaml")

/* The renderer's media path makes `new Image()`; Node has none. */
installImage()

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback
}
const has = (name) => argv.includes(`--${name}`)

const source = argv[0]
const outDir = argv[1]
if (!source || !outDir) {
  console.error("usage: render-film.mjs <document.ov> <outDir> [--fps 24] [--at 12.5]")
  process.exit(2)
}

const fps = Number(flag("fps", 24))
const width = Number(flag("width", 1920))
const height = Number(flag("height", 1080))
const chrome = !has("no-chrome")
const only = flag("at", null)

const doc = yaml.load(readFileSync(source, "utf8"))
const theme = themeOf(doc)
const duration = totalDuration(doc)

mkdirSync(outDir, { recursive: true })

/** One frame to SVG. */
async function frameAt(seconds) {
  const canvas = svgCanvas(width, height)
  await renderFrame({
    document: doc,
    seconds,
    width,
    height,
    // No basemaps in this film, so no tiles to load and nothing to await on
    // the network - which is what makes an offline render possible at all.
    tiles: new Map(),
    captions: true,
    chrome,
    canvas,
  })
  return canvas.toSvg(theme.page)
}

if (only !== null) {
  const seconds = Number(only)
  const svg = await frameAt(seconds)
  const name = join(outDir, `at-${String(seconds).replace(".", "_")}.svg`)
  writeFileSync(name, svg)
  console.log(name)
} else {
  const frames = Math.max(1, Math.round(duration * fps))
  const pad = String(frames).length
  let bytes = 0
  for (let i = 0; i < frames; i++) {
    const svg = await frameAt(i / fps)
    bytes += svg.length
    writeFileSync(join(outDir, `f${String(i).padStart(pad, "0")}.svg`), svg)
    if (i % 200 === 0 || i === frames - 1) {
      process.stdout.write(`\r  ${i + 1}/${frames} frames`)
    }
  }
  console.log(
    `\n  ${frames} frames at ${fps}fps, ${width}x${height}, ${(bytes / 1e6).toFixed(1)} MB of SVG`
  )
}
