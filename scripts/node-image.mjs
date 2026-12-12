/**
 * An `Image` for Node, enough for the renderer's media path.
 *
 * `loadPicture` in raster.ts does what every browser page does: make an
 * Image, set `src`, wait for `onload`, then read `naturalWidth` and
 * `naturalHeight` and hand the thing to `drawImage`. None of that exists
 * outside a browser, so the offline render drew no pictures at all — the
 * media simply never arrived and the frames came out without it, quietly,
 * which is the failure this project keeps having to design against.
 *
 * So: a class with the four members the renderer touches, reading the size
 * out of the bytes rather than decoding the picture. Nothing here draws.
 * `svg-canvas.mjs` embeds the same data URI straight into the SVG and lets
 * the rasteriser decode it once, which is both faster and more faithful than
 * decoding here and re-encoding there.
 *
 * ONLY data: URIs. A story that points at a file or a host is not
 * self-contained, and the format's own rule is that a document has to stand
 * up from its declarative data alone. If a src is not a data URI this
 * reports failure the same way a browser would for a missing file, and the
 * renderer draws the scene without the picture.
 */

/** Width and height out of a PNG's IHDR chunk. */
function pngSize(bytes) {
  if (bytes.length < 24) return null
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  if (signature.some((b, i) => bytes[i] !== b)) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/**
 * Width and height out of a JPEG's frame header.
 *
 * Walk the markers until one of the SOF kinds, which carries the size. The
 * excluded codes are the restart markers and the ones that carry no payload,
 * which have no length field to skip by.
 */
function jpegSize(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = 2
  while (at + 3 < bytes.length) {
    if (bytes[at] !== 0xff) {
      at++
      continue
    }
    const marker = bytes[at + 1]
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      at += 2
      continue
    }
    const length = view.getUint16(at + 2)
    const frame =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    if (frame) {
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) }
    }
    at += 2 + length
  }
  return null
}

function sizeOf(dataUri) {
  const comma = dataUri.indexOf(",")
  if (comma < 0 || !/^data:image\/[a-z+]+;base64$/i.test(dataUri.slice(0, comma))) {
    return null
  }
  const bytes = Buffer.from(dataUri.slice(comma + 1), "base64")
  return pngSize(bytes) ?? jpegSize(bytes)
}

class NodeImage {
  constructor() {
    this.naturalWidth = 0
    this.naturalHeight = 0
    this.width = 0
    this.height = 0
    this.complete = false
    this.crossOrigin = null
    this.onload = null
    this.onerror = null
    this._src = ""
  }

  get src() {
    return this._src
  }

  set src(value) {
    this._src = String(value)
    const size = sizeOf(this._src)
    // Asynchronous, because the renderer awaits a promise that its own
    // handler settles. Calling back before the handler is attached would
    // hang the render on a picture that had in fact already arrived.
    queueMicrotask(() => {
      if (!size) {
        this.onerror?.(new Error("not an embedded image"))
        return
      }
      this.naturalWidth = this.width = size.width
      this.naturalHeight = this.height = size.height
      this.complete = true
      this.onload?.()
    })
  }
}

/** Make `new Image()` work for the renderer. Call once, before rendering. */
export function installImage() {
  if (typeof globalThis.Image === "undefined") globalThis.Image = NodeImage
}

export { NodeImage }
