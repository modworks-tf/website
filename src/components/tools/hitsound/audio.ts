/**
 * The Hitsound Converter's audio: decoding whatever the browser can read,
 * cutting and levelling it, and writing the one kind of WAV TF2 is sure to
 * play: 16-bit PCM, mono, 44,100 Hz, with nothing but its fmt and data chunks.
 * (TF2 also takes 22,050 and 11,025 Hz, but refuses 48,000 Hz, the rate most
 * recorders and video files use, with "Invalid sample rate".)
 */

export const RATE = 44100
/** The longest cut: a hit or kill sound plays on every hit, so long ones pile up. */
export const MAX_LENGTH = 10
/** What the first cut of a new file is held to. */
export const DEFAULT_LENGTH = 1.5
/** Below this, a sample counts as silence when trimming. */
const SILENCE = 10 ** (-48 / 20)

export interface Edit {
  /** Seconds into the source. */
  start: number
  end: number
  gainDb: number
  /** Milliseconds. */
  fadeIn: number
  fadeOut: number
}

export class UnreadableAudio extends Error {}

type AnyOfflineContext = typeof OfflineAudioContext
const OfflineCtx = (): AnyOfflineContext =>
  (globalThis as any).OfflineAudioContext ?? (globalThis as any).webkitOfflineAudioContext

/**
 * The file as one channel at 44,100 Hz. The browser decodes it (WAV, MP3,
 * OGG, FLAC, M4A/AAC, Opus, WebM, the sound of an MP4, and whatever else it
 * knows) and resamples it to the context's rate on the way.
 */
export async function decode(data: ArrayBuffer): Promise<Float32Array> {
  const Ctx = OfflineCtx()
  if (!Ctx) throw new UnreadableAudio("This browser can't decode audio.")
  const ctx = new Ctx(1, 1, RATE)
  let buffer: AudioBuffer
  try {
    // The callback form too, for older Safari, whose decodeAudioData returns nothing.
    buffer = await new Promise<AudioBuffer>((resolve, reject) => {
      const p = ctx.decodeAudioData(data, resolve, reject) as Promise<AudioBuffer> | undefined
      p?.then(resolve, reject)
    })
  } catch {
    throw new UnreadableAudio("This browser couldn't read that file as audio.")
  }
  if (!buffer.length) throw new UnreadableAudio("That file has no sound in it.")
  if (buffer.sampleRate !== RATE) buffer = await resample(buffer)
  return mixdown(buffer)
}

async function resample(buffer: AudioBuffer): Promise<AudioBuffer> {
  const Ctx = OfflineCtx()
  const ctx = new Ctx(buffer.numberOfChannels, Math.ceil((buffer.length * RATE) / buffer.sampleRate), RATE)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.connect(ctx.destination)
  source.start()
  return ctx.startRendering()
}

/** Every channel averaged into one: TF2's UI sounds are mono, and mono always plays. */
function mixdown(buffer: AudioBuffer): Float32Array {
  const out = new Float32Array(buffer.length)
  const n = buffer.numberOfChannels
  for (let c = 0; c < n; c++) {
    const ch = buffer.getChannelData(c)
    for (let i = 0; i < out.length; i++) out[i] += ch[i] / n
  }
  return out
}

export const dbToGain = (db: number) => 10 ** (db / 20)
export const gainToDb = (gain: number) => (gain > 0 ? 20 * Math.log10(gain) : -Infinity)

/** The sample range an edit covers. */
export function span(source: Float32Array, edit: Pick<Edit, "start" | "end">) {
  const from = Math.max(0, Math.min(source.length, Math.round(edit.start * RATE)))
  const to = Math.max(from, Math.min(source.length, Math.round(edit.end * RATE)))
  return { from, to }
}

/** The loudest sample in a range, before any gain. */
export function peak(source: Float32Array, from: number, to: number) {
  let max = 0
  for (let i = from; i < to; i++) {
    const v = Math.abs(source[i])
    if (v > max) max = v
  }
  return max
}

/** The cut as it will be written: gain, fades, and anything past full scale clipped. */
export function render(source: Float32Array, edit: Edit): { samples: Float32Array; clipped: number } {
  const { from, to } = span(source, edit)
  const samples = source.slice(from, to)
  const gain = dbToGain(edit.gainDb)
  const fadeIn = Math.min(samples.length, Math.round((edit.fadeIn / 1000) * RATE))
  const fadeOut = Math.min(samples.length, Math.round((edit.fadeOut / 1000) * RATE))
  let clipped = 0
  for (let i = 0; i < samples.length; i++) {
    let g = gain
    if (i < fadeIn) g *= i / fadeIn
    const left = samples.length - 1 - i
    if (left < fadeOut) g *= left / fadeOut
    let v = samples[i] * g
    if (v > 1 || v < -1) {
      clipped++
      v = v > 0 ? 1 : -1
    }
    samples[i] = v
  }
  return { samples, clipped }
}

/** Where the sound starts and stops, ignoring silence at either end; null when it's all silence. */
export function audible(source: Float32Array): { start: number; end: number } | null {
  let first = 0
  while (first < source.length && Math.abs(source[first]) < SILENCE) first++
  if (first === source.length) return null
  let last = source.length - 1
  while (last > first && Math.abs(source[last]) < SILENCE) last--
  // A couple of milliseconds of lead-in, so the attack isn't shaved.
  const pad = Math.round(0.002 * RATE)
  return { start: Math.max(0, first - pad) / RATE, end: Math.min(source.length, last + 1 + pad) / RATE }
}

/** 16-bit PCM, mono, 44,100 Hz: a RIFF header, fmt, data, and nothing else. */
export function encodeWav(samples: Float32Array): Uint8Array {
  const dataSize = samples.length * 2
  const bytes = new Uint8Array(44 + dataSize)
  const v = new DataView(bytes.buffer)
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i)
  }
  ascii(0, "RIFF")
  v.setUint32(4, 36 + dataSize, true)
  ascii(8, "WAVE")
  ascii(12, "fmt ")
  v.setUint32(16, 16, true) // fmt chunk size
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, RATE, true)
  v.setUint32(28, RATE * 2, true) // bytes a second
  v.setUint16(32, 2, true) // bytes a frame
  v.setUint16(34, 16, true) // bits a sample
  ascii(36, "data")
  v.setUint32(40, dataSize, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(44 + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true)
  }
  return bytes
}
