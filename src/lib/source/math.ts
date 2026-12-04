/**
 * The bits of Source's mathlib a viewmodel needs, written the engine's way
 * (mathlib.cpp) so what's drawn here lines up with what's drawn in game.
 *
 * A matrix is Source's matrix3x4_t, row major: m[row * 4 + col], with the
 * translation in column 3. Quaternions are [x, y, z, w]. Angles are either
 * RadianEuler (x roll, y pitch, z yaw, in radians), what models store, or
 * QAngle (pitch, yaw, roll, in degrees), what the game uses for views.
 */

export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]
export type Mat34 = Float64Array

export const identity = (): Mat34 => new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])

/** AngleQuaternion( RadianEuler ). */
export function eulerToQuat(x: number, y: number, z: number): Quat {
  const sy = Math.sin(z * 0.5), cy = Math.cos(z * 0.5)
  const sp = Math.sin(y * 0.5), cp = Math.cos(y * 0.5)
  const sr = Math.sin(x * 0.5), cr = Math.cos(x * 0.5)
  const srXcp = sr * cp, crXsp = cr * sp
  const crXcp = cr * cp, srXsp = sr * sp
  return [srXcp * cy - crXsp * sy, crXsp * cy + srXcp * sy, crXcp * sy - srXsp * cy, crXcp * cy + srXsp * sy]
}

/** QuaternionAngles: back to a RadianEuler, through the matrix as the engine does. */
export function quatToEuler(q: Quat): Vec3 {
  const m = quatMatrix(q, [0, 0, 0])
  // MatrixAngles, in radians, then into RadianEuler's order (roll, pitch, yaw).
  const forward0 = m[0], forward1 = m[4], forward2 = m[8]
  const left2 = m[9], up2 = m[10]
  const xy = Math.sqrt(forward0 * forward0 + forward1 * forward1)
  let pitch: number, yaw: number, roll: number
  if (xy > 0.001) {
    yaw = Math.atan2(forward1, forward0)
    pitch = Math.atan2(-forward2, xy)
    roll = Math.atan2(left2, up2)
  } else {
    yaw = Math.atan2(-m[1], m[5])
    pitch = Math.atan2(-forward2, xy)
    roll = 0
  }
  return [roll, pitch, yaw]
}

/** QuaternionMatrix with a position. */
export function quatMatrix(q: Quat, pos: Vec3, out: Mat34 = new Float64Array(12)): Mat34 {
  const [x, y, z, w] = q
  out[0] = 1 - 2 * y * y - 2 * z * z
  out[4] = 2 * x * y + 2 * w * z
  out[8] = 2 * x * z - 2 * w * y
  out[1] = 2 * x * y - 2 * w * z
  out[5] = 1 - 2 * x * x - 2 * z * z
  out[9] = 2 * y * z + 2 * w * x
  out[2] = 2 * x * z + 2 * w * y
  out[6] = 2 * y * z - 2 * w * x
  out[10] = 1 - 2 * x * x - 2 * y * y
  out[3] = pos[0]
  out[7] = pos[1]
  out[11] = pos[2]
  return out
}

/** ConcatTransforms( a, b ): a applied after b. */
export function concat(a: Mat34, b: Mat34, out: Mat34 = new Float64Array(12)): Mat34 {
  const r = new Float64Array(12)
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) {
      r[i * 4 + j] = a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j] + (j === 3 ? a[i * 4 + 3] : 0)
    }
  }
  out.set(r)
  return out
}

/** AngleMatrix( QAngle ) in degrees, with a position. */
export function angleMatrix(pitch: number, yaw: number, roll: number, pos: Vec3 = [0, 0, 0]): Mat34 {
  const rad = Math.PI / 180
  const sy = Math.sin(yaw * rad), cy = Math.cos(yaw * rad)
  const sp = Math.sin(pitch * rad), cp = Math.cos(pitch * rad)
  const sr = Math.sin(roll * rad), cr = Math.cos(roll * rad)
  const m = new Float64Array(12)
  m[0] = cp * cy
  m[4] = cp * sy
  m[8] = -sp
  const crcy = cr * cy, crsy = cr * sy, srcy = sr * cy, srsy = sr * sy
  m[1] = sp * srcy - crsy
  m[5] = sp * srsy + crcy
  m[9] = sr * cp
  m[2] = sp * crcy + srsy
  m[6] = sp * crsy - srcy
  m[10] = cr * cp
  m[3] = pos[0]
  m[7] = pos[1]
  m[11] = pos[2]
  return m
}

/** The quaternion of a rotation matrix (MatrixQuaternion). */
export function matrixQuat(m: Mat34): Quat {
  const trace = m[0] + m[5] + m[10]
  let x: number, y: number, z: number, w: number
  if (trace >= 1e-6) {
    const s = 2 * Math.sqrt(1 + trace)
    x = (m[9] - m[6]) / s
    y = (m[2] - m[8]) / s
    z = (m[4] - m[1]) / s
    w = 0.25 * s
  } else if (m[0] > m[5] && m[0] > m[10]) {
    const s = 2 * Math.sqrt(1 + m[0] - m[5] - m[10])
    x = 0.25 * s
    y = (m[4] + m[1]) / s
    z = (m[2] + m[8]) / s
    w = (m[9] - m[6]) / s
  } else if (m[5] > m[10]) {
    const s = 2 * Math.sqrt(1 + m[5] - m[0] - m[10])
    x = (m[4] + m[1]) / s
    y = 0.25 * s
    z = (m[9] + m[6]) / s
    w = (m[2] - m[8]) / s
  } else {
    const s = 2 * Math.sqrt(1 + m[10] - m[0] - m[5])
    x = (m[2] + m[8]) / s
    y = (m[9] + m[6]) / s
    z = 0.25 * s
    w = (m[4] - m[1]) / s
  }
  return [x, y, z, w]
}

export function invert(m: Mat34): Mat34 {
  // Rotation part transposed, translation rotated back (MatrixInvert, rigid only).
  const out = new Float64Array(12)
  out[0] = m[0]; out[1] = m[4]; out[2] = m[8]
  out[4] = m[1]; out[5] = m[5]; out[6] = m[9]
  out[8] = m[2]; out[9] = m[6]; out[10] = m[10]
  for (let i = 0; i < 3; i++) out[i * 4 + 3] = -(out[i * 4] * m[3] + out[i * 4 + 1] * m[7] + out[i * 4 + 2] * m[11])
  return out
}

/** A general 3x4 inverse, for matrices that may carry scale (poseToBone). */
export function invertGeneral(m: Mat34): Mat34 {
  const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10]
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g
  const det = a * A + b * B + c * C
  const inv = 1 / det
  const out = new Float64Array(12)
  out[0] = A * inv; out[1] = -(b * i - c * h) * inv; out[2] = (b * f - c * e) * inv
  out[4] = B * inv; out[5] = (a * i - c * g) * inv; out[6] = -(a * f - c * d) * inv
  out[8] = C * inv; out[9] = -(a * h - b * g) * inv; out[10] = (a * e - b * d) * inv
  for (let r = 0; r < 3; r++) out[r * 4 + 3] = -(out[r * 4] * m[3] + out[r * 4 + 1] * m[7] + out[r * 4 + 2] * m[11])
  return out
}

/** QuaternionSlerp, as bone_setup blends sequences with. */
export function slerp(p: Quat, q: Quat, t: number): Quat {
  // QuaternionAlign first: take the shorter way round.
  let a = 0, b = 0
  for (let i = 0; i < 4; i++) {
    a += (p[i] - q[i]) * (p[i] - q[i])
    b += (p[i] + q[i]) * (p[i] + q[i])
  }
  const qt: Quat = a > b ? [-q[0], -q[1], -q[2], -q[3]] : [...q]
  const cosom = p[0] * qt[0] + p[1] * qt[1] + p[2] * qt[2] + p[3] * qt[3]
  let sclp: number, sclq: number
  if (1 + cosom > 1e-6) {
    if (1 - cosom > 1e-6) {
      const omega = Math.acos(cosom)
      const sinom = Math.sin(omega)
      sclp = Math.sin((1 - t) * omega) / sinom
      sclq = Math.sin(t * omega) / sinom
    } else {
      sclp = 1 - t
      sclq = t
    }
    return [sclp * p[0] + sclq * qt[0], sclp * p[1] + sclq * qt[1], sclp * p[2] + sclq * qt[2], sclp * p[3] + sclq * qt[3]]
  }
  const perp: Quat = [-qt[1], qt[0], -qt[3], qt[2]]
  sclp = Math.sin((1 - t) * 0.5 * Math.PI)
  sclq = Math.sin(t * 0.5 * Math.PI)
  return [sclp * p[0] + sclq * perp[0], sclp * p[1] + sclq * perp[1], sclp * p[2] + sclq * perp[2], perp[3]]
}

/** A float16 (as in Vector48) to a number. */
export function halfToFloat(h: number) {
  const s = h & 0x8000 ? -1 : 1
  const e = (h >> 10) & 0x1f
  const f = h & 0x3ff
  if (e === 0) return s * 2 ** -14 * (f / 1024)
  if (e === 31) return f ? NaN : s * Infinity
  return s * 2 ** (e - 15) * (1 + f / 1024)
}

/** A number to the nearest float16. */
export function floatToHalf(v: number) {
  const f32 = new Float32Array([v])
  const u = new Uint32Array(f32.buffer)[0]
  const sign = (u >> 16) & 0x8000
  let exp = ((u >> 23) & 0xff) - 127 + 15
  let mant = u & 0x7fffff
  if (exp <= 0) {
    if (exp < -10) return sign
    mant |= 0x800000
    const shift = 14 - exp
    let half = mant >> shift
    if ((mant >> (shift - 1)) & 1) half++
    return sign | half
  }
  if (exp >= 31) return sign | 0x7c00
  let half = sign | (exp << 10) | (mant >> 13)
  if (mant & 0x1000) half++ // round to nearest
  return half
}
