/**
 * Writes a VTF texture (Valve Texture Format, version 7.2) from RGBA pixels:
 * one uncompressed BGRA8888 image with no mipmaps and no thumbnail, which is
 * what a TF2 crosshair needs. Layout per VTFLib's SVTFHeader_72 (packed, 80
 * bytes), then the image itself.
 */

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
