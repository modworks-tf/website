/**
 * Source 2's compiled sounds (.vsnd_c, from CS2, Deadlock, Dota 2, Half-Life:
 * Alyx and the like), turned into bytes the browser can decode: the MP3 inside
 * as it is, PCM wrapped in a WAV header, and ADPCM decoded to PCM first.
 *
 * Layout as ValveResourceFormat reads it (Resource.cs, Sound.cs, BinaryKV3.cs),
 * and checked against Deadlock's own files:
 *
 *   uint32 fileSize      the resource part; the audio stream follows it
 *   uint16 headerVersion 12
 *   uint16 version       the sound's version: 0-4 keep its info in DATA, 5 in CTRL
 *   uint32 blockOffset   from its own field
 *   uint32 blockCount    then 12-byte entries: FourCC, offset (from its own field), size
 *
 * The audio is the `streamingSize` bytes from `fileSize` on.
 */

export class VsndError extends Error {}

type Format = "MP3" | "PCM8" | "PCM16" | "ADPCM"

interface SoundInfo {
  format: Format
  rate: number
  channels: number
  streamingSize: number
  /** ADPCM's WAVEFORMATEX, without the RIFF fmt chunk around it. */
  header?: Uint8Array
}

/** Whether these bytes look like a Source 2 resource rather than any other file. */
export function isVsnd(bytes: Uint8Array) {
  if (bytes.length < 16) return false
  const v = view(bytes)
  const size = v.getUint32(0, true)
  return v.getUint16(4, true) === 12 && v.getUint32(8, true) === 8 && size >= 16 && size <= bytes.length && v.getUint32(12, true) < 64
}

/** The sound as a file decodeAudioData reads: an MP3, or a WAV. */
export function vsndToPlayable(bytes: Uint8Array): ArrayBuffer {
  if (!isVsnd(bytes)) throw new VsndError("That isn't a Source 2 sound file (.vsnd_c).")
  const v = view(bytes)
  const fileSize = v.getUint32(0, true)
  const version = v.getUint16(6, true)
  const blocks = new Map<string, { offset: number; size: number }>()
  const count = v.getUint32(12, true)
  for (let i = 0; i < count; i++) {
    const at = 8 + v.getUint32(8, true) + i * 12
    if (at + 12 > bytes.length) break
    const type = String.fromCharCode(...bytes.subarray(at, at + 4))
    blocks.set(type, { offset: at + 4 + v.getInt32(at + 4, true), size: v.getUint32(at + 8, true) })
  }

  const stream = bytes.subarray(fileSize)
  let info: SoundInfo | null = null
  let infoError: unknown = null
  try {
    info = readInfo(bytes, version, blocks)
  } catch (error) {
    infoError = error
  }
  if (!info) {
    // No info we can read; an MP3 or WAV inside still decodes on its own.
    if (sniff(stream) !== "other") return copy(stream)
    if (infoError instanceof VsndError) throw infoError
    throw new VsndError("Couldn't read this .vsnd_c's sound info.")
  }

  if (!stream.length || !info.streamingSize)
    throw new VsndError("This .vsnd_c has no sound of its own. It only points at another file, so open that one instead.")
  const data = stream.subarray(0, Math.min(stream.length, info.streamingSize))
  if (data.length < info.streamingSize) throw new VsndError("This .vsnd_c is cut short: its sound data isn't all there.")

  switch (info.format) {
    case "MP3":
      return copy(data)
    case "PCM8":
    case "PCM16":
      return wav(data, info.rate, info.channels, info.format === "PCM8" ? 8 : 16)
    case "ADPCM":
      return adpcmToWav(data, info)
  }
}

function readInfo(bytes: Uint8Array, version: number, blocks: Map<string, { offset: number; size: number }>): SoundInfo | null {
  const ctrl = blocks.get("CTRL")
  if (ctrl && ctrl.size) {
    const root = readKv3(bytes.subarray(ctrl.offset, ctrl.offset + ctrl.size)) as Record<string, any> | null
    const sound = root?.m_vSound
    if (sound) {
      const format = String(sound.m_nFormat ?? "").toUpperCase()
      if (format !== "MP3" && format !== "PCM8" && format !== "PCM16" && format !== "ADPCM")
        throw new VsndError(`This .vsnd_c holds ${format || "an unknown"} audio, which the converter can't read.`)
      if (format === "ADPCM") throw new VsndError("This .vsnd_c holds ADPCM audio stored the newer way, which the converter can't read yet.")
      return {
        format,
        rate: Number(sound.m_nRate),
        channels: Number(sound.m_nChannels),
        streamingSize: Number(sound.m_nStreamingSize),
      }
    }
  }

  const data = blocks.get("DATA")
  if (!data || !data.size) return null
  if (version > 4) throw new VsndError(`This .vsnd_c is version ${version}, which the converter doesn't know.`)
  const v = view(bytes)
  let p = data.offset
  let format: Format
  let rate: number
  let channels: number
  if (version === 4) {
    rate = v.getUint16(p, true)
    format = (["PCM16", "PCM8", "MP3", "ADPCM"] as const)[bytes[p + 2]]
    channels = bytes[p + 3]
    if (!format) throw new VsndError("This .vsnd_c's audio format is unknown.")
    p += 4
  } else {
    const packed = v.getUint32(p, true)
    p += 4
    const bits = (packed >>> 2) & 0x1f
    const type = packed & 3
    const wave = (packed >>> 12) & 3
    channels = (packed >>> 7) & 3
    rate = (packed >>> 14) & 0xffff
    // 0 is AAC, which the engine plays as 16-bit PCM; 1 is WAV; 2 is MP3.
    format = type === 2 ? "MP3" : type === 1 && wave === 2 ? "ADPCM" : type === 1 && bits === 8 ? "PCM8" : "PCM16"
    if (type > 2) throw new VsndError("This .vsnd_c's audio format is unknown.")
  }
  p += 12 // loop start, sample count, duration
  p += 4 // sentence
  const headerAt = p
  const headerOffset = v.getUint32(p, true)
  const headerSize = v.getInt32(p + 4, true)
  const streamingSize = v.getUint32(p + 8, true)
  const header = headerSize > 0 ? bytes.slice(headerAt + headerOffset, headerAt + headerOffset + headerSize) : undefined
  return { format, rate, channels, streamingSize, header }
}

type Sniffed = "mp3" | "wav" | "other"
function sniff(b: Uint8Array): Sniffed {
  if (b.length < 4) return "other"
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return "mp3"
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return "mp3"
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return "wav"
  return "other"
}

function wav(data: Uint8Array, rate: number, channels: number, bits: number): ArrayBuffer {
  if (!rate || !channels) throw new VsndError("This .vsnd_c doesn't say its sample rate or channels.")
  const out = new Uint8Array(44 + data.length)
  const v = view(out)
  const ascii = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)))
  const frame = channels * (bits / 8)
  ascii(0, "RIFF")
  v.setUint32(4, 36 + data.length, true)
  ascii(8, "WAVE")
  ascii(12, "fmt ")
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, channels, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * frame, true)
  v.setUint16(32, frame, true)
  v.setUint16(34, bits, true)
  ascii(36, "data")
  v.setUint32(40, data.length, true)
  out.set(data, 44)
  return out.buffer
}

/** Microsoft ADPCM to 16-bit PCM: browsers don't decode it themselves. */
function adpcmToWav(data: Uint8Array, info: SoundInfo): ArrayBuffer {
  const h = info.header
  if (!h || h.length < 20) throw new VsndError("This .vsnd_c's ADPCM audio has no header to decode it with.")
  const hv = view(h)
  const tag = hv.getUint16(0, true)
  if (tag !== 2) throw new VsndError(`This .vsnd_c's audio is ADPCM of a kind (0x${tag.toString(16)}) the converter can't decode.`)
  const channels = hv.getUint16(2, true)
  const rate = hv.getUint32(4, true)
  const blockAlign = hv.getUint16(12, true)
  const perBlock = hv.getUint16(18, true)
  const coefCount = hv.getUint16(20, true)
  const coef1: number[] = []
  const coef2: number[] = []
  for (let i = 0; i < coefCount; i++) {
    coef1.push(hv.getInt16(22 + i * 4, true))
    coef2.push(hv.getInt16(24 + i * 4, true))
  }
  if (!channels || !blockAlign || !perBlock || !coefCount) throw new VsndError("This .vsnd_c's ADPCM header is damaged.")

  const ADAPT = [230, 230, 230, 230, 307, 409, 512, 614, 768, 614, 512, 409, 307, 230, 230, 230]
  const blocks = Math.ceil(data.length / blockAlign)
  const pcm = new Int16Array(blocks * perBlock * channels)
  const dv = view(data)
  let o = 0
  const pred = new Array(channels).fill(0)
  const delta = new Array(channels).fill(0)
  const s1 = new Array(channels).fill(0)
  const s2 = new Array(channels).fill(0)
  for (let b = 0; b < blocks; b++) {
    let p = b * blockAlign
    const end = Math.min(data.length, p + blockAlign)
    if (end - p < 7 * channels) break
    for (let c = 0; c < channels; c++) pred[c] = Math.min(data[p++], coefCount - 1)
    for (let c = 0; c < channels; c++, p += 2) delta[c] = dv.getInt16(p, true)
    for (let c = 0; c < channels; c++, p += 2) s1[c] = dv.getInt16(p, true)
    for (let c = 0; c < channels; c++, p += 2) s2[c] = dv.getInt16(p, true)
    for (let c = 0; c < channels; c++) pcm[o++] = s2[c]
    for (let c = 0; c < channels; c++) pcm[o++] = s1[c]
    let c = 0
    const nibble = (n: number) => {
      const signed = n >= 8 ? n - 16 : n
      let s = ((s1[c] * coef1[pred[c]] + s2[c] * coef2[pred[c]]) >> 8) + signed * delta[c]
      s = s > 32767 ? 32767 : s < -32768 ? -32768 : s
      s2[c] = s1[c]
      s1[c] = s
      delta[c] = Math.max(16, (ADAPT[n] * delta[c]) >> 8)
      pcm[o++] = s
      c = (c + 1) % channels
    }
    // The rest of the block: each byte two samples, high nibble first; in stereo they alternate channels.
    const left = (perBlock - 2) * channels
    for (let k = 0; k < left && p < end; k += 2) {
      const byte = data[p++]
      nibble(byte >> 4)
      nibble(byte & 15)
    }
  }
  const bytes = new Uint8Array(pcm.buffer, 0, o * 2)
  return wav(bytes, rate || info.rate, channels, 16)
}

/* ---- Binary KV3, version 5, as far as reading a sound's CTRL block needs ---- */

const KV3_V5 = 0x4b563305

enum T {
  NULL = 1,
  BOOLEAN = 2,
  INT64 = 3,
  UINT64 = 4,
  DOUBLE = 5,
  STRING = 6,
  BINARY_BLOB = 7,
  ARRAY = 8,
  OBJECT = 9,
  ARRAY_TYPED = 10,
  INT32 = 11,
  UINT32 = 12,
  TRUE = 13,
  FALSE = 14,
  INT64_ZERO = 15,
  INT64_ONE = 16,
  DOUBLE_ZERO = 17,
  DOUBLE_ONE = 18,
  FLOAT = 19,
  INT16 = 20,
  UINT16 = 21,
  INT8 = 22,
  UINT8 = 23,
  ARRAY_BYTE_LENGTH = 24,
  ARRAY_AUXILIARY = 25,
  UINT32_ZERO = 26,
  UINT32_ONE = 27,
}

/** Cursors into one buffer's lanes: 1-, 2-, 4- and 8-byte values, each aligned to its size. */
class Lanes {
  b1: number
  b2: number
  b4: number
  b8: number
  end: number
  constructor(
    readonly v: DataView,
    start: number,
    c1: number,
    c2: number,
    c4: number,
    c8: number
  ) {
    let p = start
    this.b1 = p
    p += c1
    if (c2) p = (p + 1) & ~1
    this.b2 = p
    p += c2 * 2
    if (c4) p = (p + 3) & ~3
    this.b4 = p
    p += c4 * 4
    if (c8) p = (p + 7) & ~7
    this.b8 = p
    p += c8 * 8
    this.end = p
  }
  u8() {
    return this.v.getUint8(this.b1++)
  }
  i8() {
    return this.v.getInt8(this.b1++)
  }
  i16() {
    const x = this.v.getInt16(this.b2, true)
    this.b2 += 2
    return x
  }
  u16() {
    const x = this.v.getUint16(this.b2, true)
    this.b2 += 2
    return x
  }
  i32() {
    const x = this.v.getInt32(this.b4, true)
    this.b4 += 4
    return x
  }
  u32() {
    const x = this.v.getUint32(this.b4, true)
    this.b4 += 4
    return x
  }
  f32() {
    const x = this.v.getFloat32(this.b4, true)
    this.b4 += 4
    return x
  }
  i64() {
    const x = Number(this.v.getBigInt64(this.b8, true))
    this.b8 += 8
    return x
  }
  u64() {
    const x = Number(this.v.getBigUint64(this.b8, true))
    this.b8 += 8
    return x
  }
  f64() {
    const x = this.v.getFloat64(this.b8, true)
    this.b8 += 8
    return x
  }
}

/** The tree in a KV3 block (version 5, uncompressed or LZ4); null for any other kind. */
export function readKv3(block: Uint8Array): unknown {
  if (block.length < 120) return null
  const h = view(block)
  if (h.getUint32(0, true) !== KV3_V5) return null
  const compression = h.getUint32(20, true)
  const at = (n: number) => h.getInt32(n, true)
  const count1 = at(28)
  const count4 = at(32)
  const count8 = at(36)
  const countTypes = at(40)
  const count2 = at(64)
  const size1 = at(72)
  const packed1 = at(76)
  const size2 = at(80)
  const packed2 = at(84)
  const [b1_2, b2_2, b4_2, b8_2] = [at(88), at(92), at(96), at(100)]
  const objects2 = at(108)

  let p = 120
  let buf1: Uint8Array
  let buf2: Uint8Array
  if (compression === 1) {
    buf1 = lz4Block(block.subarray(p, p + packed1), size1)
    p += packed1
    buf2 = lz4Block(block.subarray(p, p + packed2), size2)
  } else if (compression === 0) {
    buf1 = block.subarray(p, p + size1)
    buf2 = block.subarray(p + size1, p + size1 + size2)
  } else throw new VsndError("This .vsnd_c's info is compressed with zstd, which the converter can't read.")

  // Buffer 1: the strings (its 1-byte lane, counted by the first 4-byte value), then values for auxiliary arrays.
  const one = new Lanes(view(buf1), 0, count1, count2, count4, count8)
  const strings: string[] = []
  const nStrings = one.i32()
  const decoder = new TextDecoder()
  for (let i = 0; i < nStrings; i++) {
    const end = buf1.indexOf(0, one.b1)
    if (end < 0) break
    strings.push(decoder.decode(buf1.subarray(one.b1, end)))
    one.b1 = end + 1
  }

  // Buffer 2: each object's member count, then the lanes, then the types.
  const v2 = view(buf2)
  const two = new Lanes(v2, objects2 * 4, b1_2, b2_2, b4_2, b8_2)
  let objectAt = 0
  let typeAt = two.end
  const typesEnd = typeAt + countTypes
  const type = () => {
    if (typeAt >= typesEnd) throw new VsndError("This .vsnd_c's info is damaged.")
    const t = buf2[typeAt++]
    if (t & 0x80) typeAt++ // a flag byte
    if (t & 0x40) typeAt++
    return t & 0x3f
  }
  const str = (i: number) => strings[i] ?? ""

  const value = (t: number, lanes: Lanes): unknown => {
    switch (t) {
      case T.NULL:
        return null
      case T.TRUE:
        return true
      case T.FALSE:
        return false
      case T.INT64_ZERO:
      case T.DOUBLE_ZERO:
      case T.UINT32_ZERO:
        return 0
      case T.INT64_ONE:
      case T.DOUBLE_ONE:
      case T.UINT32_ONE:
        return 1
      case T.BOOLEAN:
        return lanes.u8() !== 0
      case T.INT8:
        return lanes.i8()
      case T.UINT8:
        return lanes.u8()
      case T.INT16:
        return lanes.i16()
      case T.UINT16:
        return lanes.u16()
      case T.INT32:
        return lanes.i32()
      case T.UINT32:
        return lanes.u32()
      case T.FLOAT:
        return lanes.f32()
      case T.INT64:
        return lanes.i64()
      case T.UINT64:
        return lanes.u64()
      case T.DOUBLE:
        return lanes.f64()
      // Strings, keys and lengths always come from buffer 2, even inside an auxiliary array.
      case T.STRING:
        return str(two.i32())
      case T.BINARY_BLOB:
        return null // its bytes are after the tree, and nothing here needs them
      case T.ARRAY: {
        const n = two.i32()
        const out = []
        for (let i = 0; i < n; i++) out.push(value(type(), two))
        return out
      }
      case T.ARRAY_TYPED:
      case T.ARRAY_BYTE_LENGTH:
      case T.ARRAY_AUXILIARY: {
        const n = t === T.ARRAY_TYPED ? two.i32() : two.u8()
        const element = type()
        const from = t === T.ARRAY_AUXILIARY ? one : two
        const out = []
        for (let i = 0; i < n; i++) out.push(value(element, from))
        return out
      }
      case T.OBJECT: {
        const n = v2.getInt32(objectAt, true)
        objectAt += 4
        const out: Record<string, unknown> = {}
        for (let i = 0; i < n; i++) {
          const t = type()
          const key = str(two.i32())
          out[key] = value(t, two)
        }
        return out
      }
      default:
        throw new VsndError(`This .vsnd_c's info has a value of a kind (${t}) the converter doesn't know.`)
    }
  }
  return value(type(), two)
}

/** One raw LZ4 block (not the framed format). */
function lz4Block(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size)
  let i = 0
  let o = 0
  const length = (n: number) => {
    if (n === 15) {
      let b: number
      do {
        b = src[i++]
        n += b
      } while (b === 255 && i < src.length)
    }
    return n
  }
  while (i < src.length) {
    const token = src[i++]
    const literals = length(token >> 4)
    if (o + literals > size || i + literals > src.length) throw new VsndError("This .vsnd_c's info is damaged.")
    out.set(src.subarray(i, i + literals), o)
    i += literals
    o += literals
    if (i >= src.length) break
    const offset = src[i] | (src[i + 1] << 8)
    i += 2
    const match = length(token & 15) + 4
    if (!offset || offset > o || o + match > size) throw new VsndError("This .vsnd_c's info is damaged.")
    // Byte by byte: a match may overlap what it's writing.
    for (let k = 0; k < match; k++, o++) out[o] = out[o - offset]
  }
  if (o !== size) throw new VsndError("This .vsnd_c's info is damaged.")
  return out
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const copy = (b: Uint8Array) => b.slice().buffer
