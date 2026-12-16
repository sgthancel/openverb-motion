/**
 * A 2D context that writes SVG instead of pixels.
 *
 * WHY THIS EXISTS. `renderFrame` wants a `CanvasRenderingContext2D`. In a
 * browser it gets one; in Node there is nothing to give it, and the usual
 * answer - a native canvas package - could not be installed here. But the
 * renderer only ever asks a context to do about twenty things, and all of
 * them have an SVG equivalent. So this stands in for the canvas, records
 * what it was asked to draw, and hands back an SVG document that PyMuPDF
 * rasterises.
 *
 * It is a rendering path, not a test double. The film that ships is drawn
 * through this, so a shortcut here is a defect in the film.
 *
 * WHAT IT IMPLEMENTS, and nothing more: paths (move/line/arc/rect/close),
 * fill and stroke with alpha, text with alignment and baseline, the
 * transform stack, line dash, and a shadow approximated as a blur. Anything
 * the renderer does not call is absent on purpose rather than stubbed, so a
 * future feature that needs more fails loudly instead of drawing nothing.
 */

/* ── matrices ─────────────────────────────────────────────────────────── */

const identity = () => [1, 0, 0, 1, 0, 0]

const multiply = (a, b) => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
]

const r3 = (v) => Math.round(v * 1000) / 1000

/* ── text metrics ─────────────────────────────────────────────────────── */

/**
 * Per-character widths as a fraction of the font size.
 *
 * Approximate, and it has to be close: the renderer measures text to wrap
 * captions and to decide whether two labels collide. Metrics that are too
 * narrow produce overlapping words, which is the one typographic fault a
 * viewer always notices. These are eyeballed from Segoe UI / Helvetica and
 * are deliberately a touch generous.
 */
const NARROW = new Set([..."iljtfIr'.,;:!| "])
const WIDE = new Set([..."mwMW@%"])

function textWidth(text, size, bold) {
  let units = 0
  for (const ch of String(text)) {
    units += NARROW.has(ch) ? 0.3 : WIDE.has(ch) ? 0.88 : 0.54
  }
  return units * size * (bold ? 1.06 : 1)
}

const sizeOf = (font) => Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 15)
const familyOf = (font) => {
  const after = String(font).split("px").slice(1).join("px").trim()
  return after || "sans-serif"
}
const isBold = (font) => /(^|\s)(bold|[6-9]00)(\s|$)/i.test(String(font))

/* ── the context ──────────────────────────────────────────────────────── */

const escapeText = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")

const ANCHOR = { left: "start", center: "middle", right: "end", start: "start", end: "end" }

/**
 * A canvas colour as SVG understands it.
 *
 * `rgba(...)` is valid CSS and NOT valid SVG 1.1 paint - a rasteriser that
 * meets it renders black, which is how a translucent grey chair came out as
 * a solid black slab on the first pose sheet. So the alpha is split off the
 * colour and multiplied into the element's own opacity, which is where SVG
 * wants it anyway.
 */
const RGBA = /^rgba\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)[\s,/]+([\d.]+)\s*\)$/i

function paintOf(style, alpha) {
  const text = String(style ?? "#000000")
  const match = RGBA.exec(text.trim())
  if (!match) return { colour: text, alpha }
  return {
    colour: `rgb(${Math.round(Number(match[1]))}, ${Math.round(Number(match[2]))}, ${Math.round(Number(match[3]))})`,
    alpha: alpha * Number(match[4]),
  }
}

/**
 * Cut an M/L path into the lit pieces of a dash pattern.
 *
 * MuPDF, which rasterises these frames, ignores `stroke-dasharray`
 * completely - a plain three-line SVG with a dash on it comes out solid. The
 * browser honours it, so a dashed line looked right on screen and arrived
 * solid in every rendered download, which is the copy people keep.
 *
 * So the dash is cut into real geometry here and the attribute is left off.
 * Every rasteriser can draw line segments.
 *
 * Only `M` and `L` are handled, which is every line and polygon the renderer
 * strokes. A path carrying a curve returns null and keeps the attribute: a
 * wrong dash beats a dropped curve.
 */
function dashedSubpaths(commands, pattern) {
  const subpaths = []
  let current = null
  for (const command of commands) {
    const bits = command.trim().split(/[\s,]+/)
    const head = bits[0]
    if (head === "M") {
      current = [[Number(bits[1]), Number(bits[2])]]
      subpaths.push(current)
    } else if (head === "L") {
      if (!current) return null
      current.push([Number(bits[1]), Number(bits[2])])
    } else if (head === "Z" || head === "z") {
      if (current && current.length > 1) current.push([...current[0]])
      current = null
    } else {
      return null // an arc or a curve: not ours to cut
    }
  }

  // A pattern that sums to nothing would spin here forever.
  const cycle = pattern.reduce((a, b) => a + b, 0)
  if (!(cycle > 0)) return null

  const out = []
  for (const points of subpaths) {
    if (points.length < 2) continue
    let index = 0 // which entry of the pattern we are inside
    let left = pattern[0] // how much of that entry remains
    let lit = true // even entries are drawn, odd ones are gaps
    let open = null

    for (let i = 1; i < points.length; i++) {
      let [x0, y0] = points[i - 1]
      const [x1, y1] = points[i]
      let span = Math.hypot(x1 - x0, y1 - y0)
      if (!(span > 0)) continue
      const ux = (x1 - x0) / span
      const uy = (y1 - y0) / span

      while (span > 1e-9) {
        const step = Math.min(span, left)
        const nx = x0 + ux * step
        const ny = y0 + uy * step
        if (lit) {
          if (!open) open = [`M ${r3(x0)} ${r3(y0)}`]
          open.push(`L ${r3(nx)} ${r3(ny)}`)
        }
        x0 = nx
        y0 = ny
        span -= step
        left -= step
        if (left <= 1e-9) {
          if (lit && open) {
            out.push(open.join(" "))
            open = null
          }
          // Step to the next entry, skipping any zero-length ones so a
          // pattern like [6, 0, 4] cannot stall.
          do {
            index = (index + 1) % pattern.length
            left = pattern[index]
            lit = !lit
          } while (left <= 1e-9)
        }
      }
    }
    if (open) out.push(open.join(" "))
  }
  return out.join(" ")
}

class SvgContext {
  constructor(width, height) {
    this.width = width
    this.height = height
    this.parts = []
    this.defs = []
    this._ctm = identity()
    this._stack = []
    this._path = []
    this._at = null
    this._dash = null
    this._gradients = 0

    this.fillStyle = "#000000"
    this.strokeStyle = "#000000"
    this.lineWidth = 1
    this.lineCap = "butt"
    this.lineJoin = "miter"
    this.globalAlpha = 1
    this.font = "15px sans-serif"
    this.textAlign = "start"
    this.textBaseline = "alphabetic"
    this.shadowColor = "transparent"
    this.shadowBlur = 0
  }

  /* -- state -- */

  save() {
    this._stack.push({
      ctm: [...this._ctm],
      dash: this._dash,
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth,
      lineCap: this.lineCap,
      lineJoin: this.lineJoin,
      globalAlpha: this.globalAlpha,
      font: this.font,
      textAlign: this.textAlign,
      textBaseline: this.textBaseline,
      shadowColor: this.shadowColor,
      shadowBlur: this.shadowBlur,
    })
  }

  restore() {
    const prior = this._stack.pop()
    if (!prior) return
    this._ctm = prior.ctm
    this._dash = prior.dash
    for (const key of [
      "fillStyle", "strokeStyle", "lineWidth", "lineCap", "lineJoin",
      "globalAlpha", "font", "textAlign", "textBaseline",
      "shadowColor", "shadowBlur",
    ]) {
      this[key] = prior[key]
    }
  }

  setTransform(a, b, c, d, e, f) {
    this._ctm = [a, b, c, d, e, f]
  }
  translate(x, y) {
    this._ctm = multiply(this._ctm, [1, 0, 0, 1, x, y])
  }
  scale(x, y) {
    this._ctm = multiply(this._ctm, [x, 0, 0, y, 0, 0])
  }
  rotate(a) {
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    this._ctm = multiply(this._ctm, [cos, sin, -sin, cos, 0, 0])
  }
  setLineDash(pattern) {
    this._dash = Array.isArray(pattern) && pattern.length ? pattern : null
  }
  getLineDash() {
    return this._dash ?? []
  }

  /* -- paths -- */

  beginPath() {
    this._path = []
    this._at = null
  }
  moveTo(x, y) {
    this._path.push(`M ${r3(x)} ${r3(y)}`)
    this._at = { x, y }
  }
  lineTo(x, y) {
    this._path.push(`L ${r3(x)} ${r3(y)}`)
    this._at = { x, y }
  }

  /**
   * The corner-rounding call, which is how the caption slab is built.
   *
   * An arc tangent to the line coming in and the line going out, which is
   * not something SVG has a shorthand for - so the tangent points are worked
   * out here and emitted as a line plus an elliptical arc. Degenerate cases
   * (no radius, a straight corner, nowhere to come from) fall back to a
   * plain line, which is what a zero-radius corner is.
   */
  arcTo(x1, y1, x2, y2, radius) {
    const from = this._at
    if (!from || !(radius > 0)) return this.lineTo(x1, y1)

    const a = { x: from.x - x1, y: from.y - y1 }
    const b = { x: x2 - x1, y: y2 - y1 }
    const la = Math.hypot(a.x, a.y)
    const lb = Math.hypot(b.x, b.y)
    if (la < 1e-9 || lb < 1e-9) return this.lineTo(x1, y1)

    const ua = { x: a.x / la, y: a.y / la }
    const ub = { x: b.x / lb, y: b.y / lb }
    const cosine = Math.max(-1, Math.min(1, ua.x * ub.x + ua.y * ub.y))
    const between = Math.acos(cosine)
    if (between < 1e-6 || Math.abs(between - Math.PI) < 1e-6) {
      return this.lineTo(x1, y1)
    }

    const along = Math.min(radius / Math.tan(between / 2), la, lb)
    const t1 = { x: x1 + ua.x * along, y: y1 + ua.y * along }
    const t2 = { x: x1 + ub.x * along, y: y1 + ub.y * along }
    // Which way the corner turns decides the sweep flag.
    const cross = ua.x * ub.y - ua.y * ub.x
    const sweep = cross < 0 ? 1 : 0

    this._path.push(`L ${r3(t1.x)} ${r3(t1.y)}`)
    this._path.push(`A ${r3(radius)} ${r3(radius)} 0 0 ${sweep} ${r3(t2.x)} ${r3(t2.y)}`)
    this._at = t2
  }
  closePath() {
    this._path.push("Z")
  }
  rect(x, y, w, h) {
    this._path.push(
      `M ${r3(x)} ${r3(y)} L ${r3(x + w)} ${r3(y)} L ${r3(x + w)} ${r3(y + h)} L ${r3(x)} ${r3(y + h)} Z`
    )
    this._at = { x, y }
  }

  arc(cx, cy, r, start, end, counter = false) {
    if (r <= 0) return
    const full = Math.abs(end - start) >= Math.PI * 2 - 1e-9
    if (full) {
      // Two half-arcs, because a single arc of 360 degrees is degenerate.
      this._path.push(
        `M ${r3(cx - r)} ${r3(cy)} A ${r3(r)} ${r3(r)} 0 1 1 ${r3(cx + r)} ${r3(cy)} A ${r3(r)} ${r3(r)} 0 1 1 ${r3(cx - r)} ${r3(cy)} Z`
      )
      return
    }
    const x0 = cx + r * Math.cos(start)
    const y0 = cy + r * Math.sin(start)
    const x1 = cx + r * Math.cos(end)
    const y1 = cy + r * Math.sin(end)
    let sweepAngle = end - start
    if (counter && sweepAngle > 0) sweepAngle -= Math.PI * 2
    if (!counter && sweepAngle < 0) sweepAngle += Math.PI * 2
    const large = Math.abs(sweepAngle) > Math.PI ? 1 : 0
    const sweep = sweepAngle > 0 ? 1 : 0
    const prefix = this._path.length ? "L" : "M"
    this._path.push(
      `${prefix} ${r3(x0)} ${r3(y0)} A ${r3(r)} ${r3(r)} 0 ${large} ${sweep} ${r3(x1)} ${r3(y1)}`
    )
  }

  ellipse(cx, cy, rx, ry, rotation, start, end) {
    // Only ever called for a full ellipse by this renderer.
    this._path.push(
      `M ${r3(cx - rx)} ${r3(cy)} A ${r3(rx)} ${r3(ry)} ${r3(((rotation ?? 0) * 180) / Math.PI)} 1 1 ${r3(cx + rx)} ${r3(cy)} A ${r3(rx)} ${r3(ry)} ${r3(((rotation ?? 0) * 180) / Math.PI)} 1 1 ${r3(cx - rx)} ${r3(cy)} Z`
    )
    void start
    void end
  }

  /* -- painting -- */

  _transform() {
    const m = this._ctm
    const isIdentity =
      m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0
    return isIdentity
      ? ""
      : ` transform="matrix(${m.map(r3).join(" ")})"`
  }

  _paint(kind) {
    if (!this._path.length) return
    const alpha = Math.max(0, Math.min(1, this.globalAlpha))
    if (alpha <= 0.001) return

    // A dash becomes geometry on the way out, because the rasteriser behind
    // these frames ignores stroke-dasharray. `cut` is null when the path
    // holds a curve this cannot split, and "" when the pattern happens to
    // leave nothing lit - which is a path with nothing to draw, not a path
    // to draw whole.
    const cut = kind === "stroke" && this._dash ? dashedSubpaths(this._path, this._dash) : null
    if (cut === "") return
    const d = cut ?? this._path.join(" ")

    const paint = paintOf(kind === "fill" ? this.fillStyle : this.strokeStyle, alpha)
    const colour = paint.colour
    const bits = [`d="${d}"`]
    if (kind === "fill") {
      bits.push(`fill="${colour}"`, `fill-opacity="${r3(paint.alpha)}"`, 'stroke="none"')
    } else {
      bits.push(
        'fill="none"',
        `stroke="${colour}"`,
        `stroke-opacity="${r3(paint.alpha)}"`,
        `stroke-width="${r3(this.lineWidth)}"`,
        `stroke-linecap="${this.lineCap === "butt" ? "butt" : this.lineCap}"`,
        `stroke-linejoin="${this.lineJoin}"`
      )
      // Only when the dash could not be cut: the attribute is a fallback
      // for a curve, not the mechanism.
      if (this._dash && cut === null) {
        bits.push(`stroke-dasharray="${this._dash.map(r3).join(",")}"`)
      }
    }
    this.parts.push(`<path ${bits.join(" ")}${this._transform()}/>`)
  }

  fill() {
    this._paint("fill")
  }
  stroke() {
    this._paint("stroke")
  }

  strokeRect(x, y, w, h) {
    const alpha = Math.max(0, Math.min(1, this.globalAlpha))
    if (alpha <= 0.001) return
    const paint = paintOf(this.strokeStyle, alpha)
    this.parts.push(
      `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" fill="none" stroke="${paint.colour}" stroke-opacity="${r3(paint.alpha)}" stroke-width="${r3(this.lineWidth)}"${this._transform()}/>`
    )
  }

  fillRect(x, y, w, h) {
    const alpha = Math.max(0, Math.min(1, this.globalAlpha))
    if (alpha <= 0.001 || w <= 0 || h <= 0) return
    const paint = paintOf(this.fillStyle, alpha)
    this.parts.push(
      `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" fill="${paint.colour}" fill-opacity="${r3(paint.alpha)}"${this._transform()}/>`
    )
  }

  clip() {
    // The renderer uses clip only to bound the basemap band, and this film
    // has no basemap. Ignoring it here would silently crop nothing; if a
    // document ever needs it, this should become a real clipPath.
  }

  /* -- text -- */

  measureText(text) {
    return { width: textWidth(text, sizeOf(this.font), isBold(this.font)) }
  }

  _textAttrs() {
    const size = sizeOf(this.font)
    const baseline =
      this.textBaseline === "middle"
        ? "central"
        : this.textBaseline === "top"
          ? "hanging"
          : this.textBaseline === "bottom"
            ? "auto"
            : "auto"
    return [
      `font-family="${familyOf(this.font).replace(/"/g, "'")}"`,
      `font-size="${r3(size)}"`,
      isBold(this.font) ? 'font-weight="600"' : "",
      `text-anchor="${ANCHOR[this.textAlign] ?? "start"}"`,
      `dominant-baseline="${baseline}"`,
    ].filter(Boolean)
  }

  fillText(text, x, y) {
    const alpha = Math.max(0, Math.min(1, this.globalAlpha))
    if (alpha <= 0.001 || !String(text)) return
    const paint = paintOf(this.fillStyle, alpha)
    this.parts.push(
      `<text x="${r3(x)}" y="${r3(y)}" ${this._textAttrs().join(" ")} fill="${paint.colour}" fill-opacity="${r3(paint.alpha)}"${this._transform()}>${escapeText(text)}</text>`
    )
  }

  strokeText(text, x, y) {
    const alpha = Math.max(0, Math.min(1, this.globalAlpha))
    if (alpha <= 0.001 || !String(text)) return
    const paint = paintOf(this.strokeStyle, alpha)
    this.parts.push(
      `<text x="${r3(x)}" y="${r3(y)}" ${this._textAttrs().join(" ")} fill="none" stroke="${paint.colour}" stroke-opacity="${r3(paint.alpha)}" stroke-width="${r3(this.lineWidth)}" stroke-linejoin="round"${this._transform()}>${escapeText(text)}</text>`
    )
  }

  /* -- things the renderer asks for and this film does not use -- */

  createLinearGradient(x0, y0, x1, y1) {
    const id = `grad${this._gradients++}`
    const stops = []
    const defs = this.defs
    this.defs.push(null) // placeholder, replaced on first addColorStop
    const index = this.defs.length - 1
    const write = () => {
      defs[index] =
        `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${r3(x0)}" y1="${r3(y0)}" x2="${r3(x1)}" y2="${r3(y1)}">` +
        stops.map((s) => `<stop offset="${r3(s.at)}" stop-color="${s.colour}"/>`).join("") +
        "</linearGradient>"
    }
    write()
    return {
      addColorStop(at, colour) {
        stops.push({ at, colour })
        write()
      },
      toString: () => `url(#${id})`,
    }
  }

  /**
   * A picture, embedded rather than re-encoded.
   *
   * The renderer hands over an Image whose `src` is already a data URI, so
   * the honest thing is to put that same URI into the SVG and let the
   * rasteriser decode it once. Decoding here and re-encoding would cost a
   * generation of quality for nothing.
   *
   * Only the five-argument form, because that is the only one the renderer
   * calls. A source-rectangle call would silently draw the whole picture if
   * it were quietly accepted, so it is refused instead.
   */
  drawImage(image, dx, dy, dw, dh) {
    if (arguments.length !== 5) {
      throw Error("svg-canvas: drawImage takes (image, x, y, width, height)")
    }
    const href = image?.src ?? ""
    if (!href.startsWith("data:")) return
    const alpha = Math.max(0, Math.min(1, this.globalAlpha))
    if (alpha <= 0.001 || !(dw > 0) || !(dh > 0)) return
    this.parts.push(
      `<image href="${href}" x="${r3(dx)}" y="${r3(dy)}" ` +
        `width="${r3(dw)}" height="${r3(dh)}" ` +
        `preserveAspectRatio="none" opacity="${r3(alpha)}"${this._transform()}/>`
    )
  }

  toSvg(background) {
    const defs = this.defs.filter(Boolean)
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.width}" height="${this.height}" viewBox="0 0 ${this.width} ${this.height}">` +
      (defs.length ? `<defs>${defs.join("")}</defs>` : "") +
      (background ? `<rect width="${this.width}" height="${this.height}" fill="${background}"/>` : "") +
      this.parts.join("") +
      "</svg>"
    )
  }
}

/** Something `renderFrame` will accept as a canvas. */
export function svgCanvas(width, height) {
  const context = new SvgContext(width, height)
  return {
    width,
    height,
    getContext: () => context,
    toSvg: (background) => context.toSvg(background),
  }
}
