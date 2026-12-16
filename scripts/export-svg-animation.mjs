#!/usr/bin/env node
/**
 * One .ov -> one animated SVG that plays in a GitHub README.
 *
 * Why this target
 * ---------------
 * GitHub serves README images through its camo proxy, and camo returns an SVG
 * byte for byte with this header:
 *
 *   Content-Security-Policy: default-src 'none'; img-src data:; style-src 'unsafe-inline'
 *
 * That is the whole specification, stated by GitHub rather than guessed:
 *
 *   SMIL <animate> / <set>      allowed - not script, not covered by the CSP
 *   inline <style>, @keyframes  allowed - style-src 'unsafe-inline'
 *   <script>                    blocked - default-src 'none'
 *   anything fetched            blocked - fonts, tiles, external images
 *   data: images                allowed - img-src data:
 *
 * So the output is a flipbook: every frame is drawn by the SAME `renderFrame`
 * the real player uses, through the same SVG canvas shim, and each frame is a
 * <g> that SMIL switches on for its slot. There is no second renderer, so
 * there is nothing to drift out of step with the first.
 *
 * Fonts are the one open edge. The shim emits <text> with a font-family, and
 * under `default-src 'none'` no webfont can load, so a generic family falls
 * back to whatever the reader has. Fine for sans-serif; convert text to paths
 * before relying on this for a particular typeface.
 *
 * usage:
 *   npx @openverb/motion render <doc.ov> <out.svg>
 *        [--fps 8] [--from 0] [--to 12] [--width 960] [--precision 1] [--no-chrome]
 */
import { createRequire } from "node:module"
import { writeFileSync, readFileSync, mkdirSync } from "node:fs"
import { dirname } from "node:path"
import { svgCanvas } from "./svg-canvas.mjs"
import { installImage } from "./node-image.mjs"

const require_ = createRequire(import.meta.url)

/**
 * Where the compiled renderer lives.
 *
 * Defaults to this repo's own `dist`. Point MOTION_DIST at an installed copy
 * - `@openverb/motion/dist` - and this script runs anywhere the package is a
 * dependency, which is how the GitHub Action uses it. The npm tarball ships
 * `dist/` and `src/` but NOT `scripts/`, so a workflow has to bring this file
 * with it and borrow the renderer from node_modules.
 *
 * Same convention as check-film-regression.mts, deliberately.
 */
const DIST = process.env.MOTION_DIST ?? "../dist"
const load = (file) => require_(`${DIST}/${file}`)

const { renderFrame } = load("raster.js")
const { totalDuration } = load("timeline.js")
const { themeOf } = load("theme.js")
const yaml = require_("js-yaml")

installImage()

const argv = process.argv.slice(2)
// `render` is optional: it reads better in a one-line install command, and
// leaves room for a second output target later without breaking this one.
if (argv[0] === "render") argv.shift()
const flag = (n, d) => {
  const i = argv.indexOf(`--${n}`)
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d
}
const has = (n) => argv.includes(`--${n}`)

const source = argv[0]
const out = argv[1]
if (!source || !out) {
  console.error(
    "usage: openverb-motion render <document.ov> <out.svg>\n" +
      "       [--fps 8] [--from 0] [--to 12] [--width 960] [--height h]\n" +
      "       [--precision 1] [--no-chrome]\n\n" +
      "Writes one animated SVG that plays in a GitHub README."
  )
  process.exit(2)
}

const fps = Number(flag("fps", 8))
const width = Number(flag("width", 960))
const height = Number(flag("height", Math.round((width * 9) / 16)))
const precision = Number(flag("precision", 1))
const chrome = !has("no-chrome")

const doc = yaml.load(readFileSync(source, "utf8"))
const theme = themeOf(doc)
const full = totalDuration(doc)
const from = Number(flag("from", 0))
const to = Math.min(Number(flag("to", full)), full)
const span = Math.max(0.1, to - from)

async function frameAt(seconds) {
  const canvas = svgCanvas(width, height)
  await renderFrame({
    document: doc,
    seconds,
    width,
    height,
    // Nothing is fetched. Not just an offline convenience: the CSP above
    // forbids it, so a frame needing a tile could not render in a README.
    tiles: new Map(),
    captions: true,
    chrome,
    canvas,
  })
  return canvas.toSvg(theme.page)
}

/** The frame's drawing, without its own <svg> wrapper. */
function inner(svg) {
  return svg.slice(svg.indexOf(">") + 1, svg.lastIndexOf("</svg>"))
}

/**
 * Shorter numbers, same picture. The shim writes three decimals; at these
 * sizes one is already well under a pixel.
 */
function thin(s, digits) {
  if (!Number.isFinite(digits) || digits >= 3) return s
  return s.replace(/-?\d+\.\d+/g, (m) => String(Number(Number(m).toFixed(digits))))
}

/**
 * The frame body as a flat list of elements.
 *
 * The shim emits only <rect>, <path> and <text>, all top level - no nesting -
 * so this split is lossless. It is checked: if the pieces do not add back up
 * to the body, the export stops rather than quietly dropping drawing.
 */
function elementsOf(body) {
  const els = body.match(/<[^>]+\/>|<text[^>]*>[\s\S]*?<\/text>/g) ?? []
  const got = els.join("").length
  if (got !== body.length) {
    throw new Error(
      `frame split lost ${body.length - got} bytes - the shim emitted something ` +
        `this exporter does not know how to take apart`
    )
  }
  return els
}

const count = Math.max(1, Math.round(span * fps))
const step = span / count

console.log(`  ${source}`)
console.log(`  ${from}s to ${to.toFixed(1)}s at ${fps}fps = ${count} frames, ${width}x${height}`)

/**
 * Most of a frame is the frame before it.
 *
 * Measured on this corpus: 92% of the elements in a clip are byte-identical
 * to one already drawn - a caption that has finished arriving, a line that
 * has finished drawing, the chrome. Emitting each distinct element once in
 * <defs> and pointing at it with <use> is the difference between a 1.4 MB
 * README asset and one around a tenth of that. <use> is plain SVG and costs
 * nothing under the CSP.
 */
const pool = new Map()
const frames = []
let raw = 0

for (let i = 0; i < count; i++) {
  const svg = await frameAt(from + i * step)
  raw += svg.length
  frames.push(
    elementsOf(thin(inner(svg), precision)).map((el) => {
      let id = pool.get(el)
      if (id === undefined) {
        id = pool.size
        pool.set(el, id)
      }
      return id
    })
  )
  if (i % 10 === 0 || i === count - 1) process.stdout.write(`\r  rendered ${i + 1}/${count}`)
}

const defs =
  "<defs>" + [...pool.keys()].map((el, i) => `<g id="e${i}">${el}</g>`).join("") + "</defs>"

const groups = frames.map((ids, i) => {
  // calcMode="discrete" makes the switch a hard cut rather than a fade, which
  // is what a flipbook wants; repeatCount="indefinite" loops it with no script.
  const a = i / count
  const b = (i + 1) / count
  const last = i === count - 1
  const keyTimes = last ? `0;${a.toFixed(5)};1` : `0;${a.toFixed(5)};${b.toFixed(5)};1`
  const values = last ? "none;inline;inline" : "none;inline;none;none"
  return (
    `<g display="none">` +
    `<animate attributeName="display" calcMode="discrete" repeatCount="indefinite" ` +
    `dur="${span.toFixed(3)}s" keyTimes="${keyTimes}" values="${values}"/>` +
    // Both spellings: href is SVG2, xlink:href is what older renderers want.
    ids.map((id) => `<use href="#e${id}" xlink:href="#e${id}"/>`).join("") +
    `</g>`
  )
})

const label = String(doc.description ?? doc.name ?? "OpenVerb animation").replace(/[<>&"]/g, "")
const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
  `width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ` +
  `role="img" aria-label="${label}">` +
  `<title>${String(doc.name ?? "")}</title>` +
  defs +
  groups.join("") +
  `</svg>`

mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, svg)

const slots = frames.reduce((n, f) => n + f.length, 0)
console.log(
  `\n  ${slots} element slots, ${pool.size} distinct (${Math.round(
    (1 - pool.size / Math.max(1, slots)) * 100
  )}% reused)` +
    `\n  ${out}` +
    `\n  ${(svg.length / 1e6).toFixed(2)} MB  (${(raw / 1e6).toFixed(2)} MB of raw frames, ${Math.round(
      (1 - svg.length / Math.max(1, raw)) * 100
    )}% smaller)` +
    `\n  no <script>, nothing fetched - valid under GitHub's camo CSP`
)
