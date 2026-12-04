/**
 * ICE, the block cipher TF2 uses for its weapon scripts (.ctx files), after
 * Matthew Kwan's reference implementation, at level 0 (Thin-ICE: 64-bit key,
 * 8 rounds). Only decryption; we only ever read these.
 */

const SMOD = [
  [333, 313, 505, 369],
  [379, 375, 319, 391],
  [361, 445, 451, 397],
  [397, 425, 395, 505],
]
const SXOR = [
  [0x83, 0x85, 0x9b, 0xcd],
  [0xcc, 0xa7, 0xad, 0x41],
  [0x4b, 0x2e, 0xd4, 0x33],
  [0xea, 0xcb, 0x2e, 0x04],
]
const PBOX = [
  0x00000001, 0x00000080, 0x00000400, 0x00002000, 0x00080000, 0x00200000, 0x01000000, 0x40000000, 0x00000008, 0x00000020,
  0x00000100, 0x00004000, 0x00010000, 0x00800000, 0x04000000, 0x20000000, 0x00000004, 0x00000010, 0x00000200, 0x00008000,
  0x00020000, 0x00400000, 0x08000000, 0x10000000, 0x00000002, 0x00000040, 0x00000800, 0x00001000, 0x00040000, 0x00100000,
  0x02000000, 0x80000000,
]
const KEYROT = [0, 1, 2, 3, 2, 1, 3, 0]

function gfMult(a: number, b: number, m: number) {
  let res = 0
  while (b) {
    if (b & 1) res ^= a
    a <<= 1
    b >>= 1
    if (a >= 256) a ^= m
  }
  return res
}

function gfExp7(b: number, m: number) {
  if (b === 0) return 0
  let x = gfMult(b, b, m)
  x = gfMult(b, x, m)
  x = gfMult(x, x, m)
  return gfMult(b, x, m)
}

function perm32(x: number) {
  let res = 0
  let i = 0
  x >>>= 0
  while (x) {
    if (x & 1) res |= PBOX[i]
    i++
    x >>>= 1
  }
  return res >>> 0
}

let SBOX: Uint32Array[] | null = null
function sboxes() {
  if (SBOX) return SBOX
  SBOX = [0, 1, 2, 3].map(() => new Uint32Array(1024))
  for (let i = 0; i < 1024; i++) {
    const col = (i >> 1) & 0xff
    const row = (i & 1) | ((i & 0x200) >> 8)
    for (let k = 0; k < 4; k++) {
      const x = gfExp7(col ^ SXOR[k][row], SMOD[k][row]) * 2 ** (24 - 8 * k)
      SBOX[k][i] = perm32(x >>> 0)
    }
  }
  return SBOX
}

function f(p: number, sk: number[]) {
  const s = sboxes()
  const tl = ((p >>> 16) & 0x3ff) | (((p >>> 14) | (p << 18)) & 0xffc00)
  const tr = (p & 0x3ff) | ((p << 2) & 0xffc00)
  let al = sk[2] & (tl ^ tr)
  let ar = al ^ tr
  al ^= tl
  al ^= sk[0]
  ar ^= sk[1]
  return (s[0][al >>> 10] | s[1][al & 0x3ff] | s[2][ar >>> 10] | s[3][ar & 0x3ff]) >>> 0
}

function schedule(key: Uint8Array) {
  const kb = [0, 0, 0, 0]
  for (let i = 0; i < 4; i++) kb[3 - i] = (key[i * 2] << 8) | key[i * 2 + 1]
  const sched: number[][] = []
  for (let i = 0; i < 8; i++) {
    const kr = KEYROT[i]
    const isk = [0, 0, 0]
    for (let j = 0; j < 15; j++) {
      for (let k = 0; k < 4; k++) {
        const idx = (kr + k) & 3
        const bit = kb[idx] & 1
        isk[j % 3] = ((isk[j % 3] << 1) | bit) >>> 0
        kb[idx] = (kb[idx] >> 1) | ((bit ^ 1) << 15)
      }
    }
    sched.push(isk)
  }
  return sched
}

/** Decrypts in 8-byte blocks; a tail shorter than a block is left as it is, as the game does. */
export function iceDecrypt(data: Uint8Array, key: string) {
  const sched = schedule(new TextEncoder().encode(key))
  const out = data.slice()
  const view = new DataView(out.buffer)
  for (let at = 0; at + 8 <= out.length; at += 8) {
    let l = view.getUint32(at)
    let r = view.getUint32(at + 4)
    for (let i = 7; i > 0; i -= 2) {
      l = (l ^ f(r, sched[i])) >>> 0
      r = (r ^ f(l, sched[i - 1])) >>> 0
    }
    view.setUint32(at, r)
    view.setUint32(at + 4, l)
  }
  return out
}

/** The key TF2's weapon scripts are encrypted with. */
export const TF_WEAPON_SCRIPT_KEY = "E2NcUkG2"
