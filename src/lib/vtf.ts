/**
 * Writes VTF textures (Valve Texture Format) from RGBA pixels. encodeVtf
 * makes a crosshair's: version 7.2, one uncompressed BGRA8888 image with no
 * mipmaps and no thumbnail. encodeSpriteVtf makes a particle's: version 7.3,
 * every mipmap, DXT5 or BGRA8888, and a sprite sheet resource when there are
 * frames. Layout per VTFLib's SVTFHeader_72/73 (packed, 80 bytes, then 7.3's
 * resource list), then the image data.
 */

import { encodeDxt5 } from "./dxt";

const HEADER_SIZE = 80;
const IMAGE_FORMAT_BGRA8888 = 12;
const IMAGE_FORMAT_NONE = -1;

/** The flags mastercomfig recommends for crosshair textures. */
export const CROSSHAIR_FLAGS =
  0x0001 | // point sample: crisp pixels rather than a blur
  0x0004 | // clamp S
  0x0008 | // clamp T
  0x0040 | // sRGB
  0x0100 | // no mipmaps
  0x0200 | // no level of detail, so low texture settings don't shrink it
  0x2000; // eight-bit alpha

export function encodeVtf(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, flags = CROSSHAIR_FLAGS) {
  if (rgba.length !== width * height * 4) throw new Error("Pixel data doesn't match the size");
  const out = new Uint8Array(HEADER_SIZE + width * height * 4);
  const view = new DataView(out.buffer);

  out.set([0x56, 0x54, 0x46, 0x00], 0); // "VTF\0"
  view.setUint32(4, 7, true); // version 7.2
  view.setUint32(8, 2, true);
  view.setUint32(12, HEADER_SIZE, true);
  view.setUint16(16, width, true);
  view.setUint16(18, height, true);
  view.setUint32(20, flags, true);
  view.setUint16(24, 1, true); // frames
  view.setUint16(26, 0, true); // first frame

  // Reflectivity: the average colour, weighted by alpha, as the engine expects.
  let r = 0, g = 0, b = 0, weight = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    r += (rgba[i] / 255) * a;
    g += (rgba[i + 1] / 255) * a;
    b += (rgba[i + 2] / 255) * a;
    weight += a;
  }
  view.setFloat32(32, weight ? r / weight : 0, true);
  view.setFloat32(36, weight ? g / weight : 0, true);
  view.setFloat32(40, weight ? b / weight : 0, true);

  view.setFloat32(48, 1, true); // bumpmap scale
  view.setInt32(52, IMAGE_FORMAT_BGRA8888, true);
  view.setUint8(56, 1); // one mipmap level: the image itself
  view.setInt32(57, IMAGE_FORMAT_NONE, true); // no low-res thumbnail…
  view.setUint8(61, 0); // …so it's 0 × 0
  view.setUint8(62, 0);
  view.setUint16(63, 1, true); // depth

  // The image, top row first, each pixel as B, G, R, A.
  for (let src = 0, dst = HEADER_SIZE; src < rgba.length; src += 4, dst += 4) {
    out[dst] = rgba[src + 2];
    out[dst + 1] = rgba[src + 1];
    out[dst + 2] = rgba[src];
    out[dst + 3] = rgba[src + 3];
  }
  return out;
}

const IMAGE_FORMAT_DXT5 = 15;

/** Halves an image: each pixel the average of four, colour weighted by alpha so edges don't darken. */
export function halve(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number) {
  const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const sx = Math.min(width - 1, x * 2 + dx), sy = Math.min(height - 1, y * 2 + dy);
        const s = (sy * width + sx) * 4;
        const alpha = rgba[s + 3];
        r += rgba[s] * alpha;
        g += rgba[s + 1] * alpha;
        b += rgba[s + 2] * alpha;
        a += alpha;
      }
      const o = (y * w + x) * 4;
      if (a) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round(a / 4);
    }
  return out;
}

export interface SpriteTexture {
  width: number;
  height: number;
  rgba: Uint8Array;
  /** DXT5 for big sprite sheets, BGRA8888 (bigger, exact) otherwise. */
  format: "dxt5" | "bgra8888";
  flags: number;
  /** A sprite sheet resource (a .sht's bytes) for SpriteCard materials. */
  sheet?: Uint8Array;
}

/**
 * A VTF (version 7.3, so it can carry resources) with every mipmap down to
 * 1×1 and, when given, a sprite sheet: what particle textures look like.
 */
export function encodeSpriteVtf(tex: SpriteTexture) {
  const { width, height } = tex;
  const levels: Uint8Array[] = [];
  let level = tex.rgba, w = width, h = height;
  for (;;) {
    if (tex.format === "dxt5") levels.push(encodeDxt5(level, w, h));
    else {
      const bgra = new Uint8Array(level.length);
      for (let i = 0; i < level.length; i += 4) {
        bgra[i] = level[i + 2];
        bgra[i + 1] = level[i + 1];
        bgra[i + 2] = level[i];
        bgra[i + 3] = level[i + 3];
      }
      levels.push(bgra);
    }
    if (w === 1 && h === 1) break;
    level = halve(level, w, h);
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }

  const resources = tex.sheet ? 2 : 1;
  const headerSize = HEADER_SIZE + resources * 8;
  const sheetSize = tex.sheet ? 4 + tex.sheet.length : 0;
  const imageSize = levels.reduce((n, l) => n + l.length, 0);
  const out = new Uint8Array(headerSize + sheetSize + imageSize);
  const view = new DataView(out.buffer);

  out.set([0x56, 0x54, 0x46, 0x00], 0);
  view.setUint32(4, 7, true);
  view.setUint32(8, 3, true); // 7.3: resources
  view.setUint32(12, headerSize, true);
  view.setUint16(16, width, true);
  view.setUint16(18, height, true);
  view.setUint32(20, tex.flags, true);
  view.setUint16(24, 1, true);
  view.setUint16(26, 0, true);
  let r = 0, g = 0, b = 0, weight = 0;
  for (let i = 0; i < tex.rgba.length; i += 4) {
    const a = tex.rgba[i + 3] / 255;
    r += (tex.rgba[i] / 255) * a;
    g += (tex.rgba[i + 1] / 255) * a;
    b += (tex.rgba[i + 2] / 255) * a;
    weight += a;
  }
  view.setFloat32(32, weight ? r / weight : 0, true);
  view.setFloat32(36, weight ? g / weight : 0, true);
  view.setFloat32(40, weight ? b / weight : 0, true);
  view.setFloat32(48, 1, true);
  view.setInt32(52, tex.format === "dxt5" ? IMAGE_FORMAT_DXT5 : IMAGE_FORMAT_BGRA8888, true);
  view.setUint8(56, levels.length);
  view.setInt32(57, IMAGE_FORMAT_NONE, true);
  view.setUint16(63, 1, true);
  view.setUint32(68, resources, true);

  // The resource list, by tag: the sheet (0x10), then the image (0x30).
  let entry = HEADER_SIZE, data = headerSize;
  if (tex.sheet) {
    out.set([0x10, 0, 0, 0], entry);
    view.setUint32(entry + 4, data, true);
    view.setUint32(data, tex.sheet.length, true);
    out.set(tex.sheet, data + 4);
    entry += 8;
    data += sheetSize;
  }
  out.set([0x30, 0, 0, 0], entry);
  view.setUint32(entry + 4, data, true);
  // Smallest mipmap first.
  for (let i = levels.length - 1; i >= 0; i--) {
    out.set(levels[i], data);
    data += levels[i].length;
  }
  return out;
}

export type VtfFormat = "dxt1" | "dxt5" | "bgra8888";
const FORMAT_IDS: Record<VtfFormat, number> = { dxt1: 13, dxt5: 15, bgra8888: IMAGE_FORMAT_BGRA8888 };

/** Bytes of one image of a level in a format: DXT works in 4×4 blocks. */
export function levelBytes(format: VtfFormat, width: number, height: number) {
  if (format === "bgra8888") return width * height * 4;
  const blocks = Math.max(1, Math.ceil(width / 4)) * Math.max(1, Math.ceil(height / 4));
  return blocks * (format === "dxt1" ? 8 : 16);
}

/**
 * A VTF (version 7.2) of already-encoded images: levels[mip][frame], mip 0
 * the full size. Written as the format lays them out: smallest mipmap
 * first, each level's frames in order. `average` is the colour the engine
 * uses for reflectivity, 0 to 1.
 */
export function writeVtf(opts: {
  width: number;
  height: number;
  format: VtfFormat;
  flags: number;
  levels: Uint8Array[][];
  average?: [number, number, number];
}) {
  const { width, height, format, flags, levels } = opts;
  const frames = levels[0].length;
  const imageSize = levels.reduce((n, l) => n + l.reduce((m, f) => m + f.length, 0), 0);
  const out = new Uint8Array(HEADER_SIZE + imageSize);
  const view = new DataView(out.buffer);
  out.set([0x56, 0x54, 0x46, 0x00], 0);
  view.setUint32(4, 7, true);
  view.setUint32(8, 2, true);
  view.setUint32(12, HEADER_SIZE, true);
  view.setUint16(16, width, true);
  view.setUint16(18, height, true);
  view.setUint32(20, flags, true);
  view.setUint16(24, frames, true);
  view.setUint16(26, 0, true);
  const [r, g, b] = opts.average ?? [0, 0, 0];
  view.setFloat32(32, r, true);
  view.setFloat32(36, g, true);
  view.setFloat32(40, b, true);
  view.setFloat32(48, 1, true);
  view.setInt32(52, FORMAT_IDS[format], true);
  view.setUint8(56, levels.length);
  view.setInt32(57, IMAGE_FORMAT_NONE, true);
  view.setUint16(63, 1, true);
  let at = HEADER_SIZE;
  for (let i = levels.length - 1; i >= 0; i--)
    for (const frame of levels[i]) {
      out.set(frame, at);
      at += frame.length;
    }
  return out;
}
