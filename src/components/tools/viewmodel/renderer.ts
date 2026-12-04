/**
 * Draws skinned viewmodels with WebGL 2. Vertices arrive already in the
 * eye's view space (Source's axes: x forward, y left, z up) and are
 * projected the way the engine projects the viewmodel: its own horizontal
 * field of view, a near plane one unit out.
 */

import type { LoadedModel, Material } from "@/lib/source/viewmodel"

const VERTEX = `#version 300 es
in vec3 aPos;
in vec3 aNormal;
in vec2 aUv;
uniform vec2 uTan;
out vec3 vNormal;
out vec2 vUv;
const float NEAR = 1.0;
const float FAR = 4096.0;
void main() {
  // Source view space to clip space: right is -y, up is z, depth is x.
  float x = aPos.x;
  gl_Position = vec4(-aPos.y / uTan.x, aPos.z / uTan.y, (x * (FAR + NEAR) - 2.0 * FAR * NEAR) / (FAR - NEAR), x);
  vNormal = aNormal;
  vUv = aUv;
}`

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec2 vUv;
uniform sampler2D uTex;
uniform bool uHasTex;
uniform bool uAlphaTest;
uniform bool uTranslucent;
out vec4 color;
void main() {
  vec4 base = uHasTex ? texture(uTex, vUv) : vec4(0.7, 0.7, 0.7, 1.0);
  if (uAlphaTest && base.a < 0.5) discard;
  vec3 n = normalize(vNormal);
  // A key light from above and behind the shoulder, half-Lambert like
  // Source's models, and a little ambient from below.
  vec3 key = normalize(vec3(-0.35, -0.45, 0.82));
  float d = dot(n, key) * 0.5 + 0.5;
  float light = 0.32 + 0.95 * d * d;
  float rim = pow(1.0 - clamp(-n.x, 0.0, 1.0), 3.0) * 0.12;
  // Opaque materials keep other data in alpha (a specular mask), not opacity.
  color = vec4(base.rgb * light + rim, uTranslucent || uAlphaTest ? base.a : 1.0);
}`

export interface DrawItem {
  model: LoadedModel
  /** Skinned into view space. */
  positions: Float32Array
  normals: Float32Array
}

/** What the editor draws with: WebGL 2, or the software fallback. */
export interface PreviewRenderer {
  /** `hfov` is the horizontal field of view in degrees. */
  draw(items: DrawItem[], hfov: number): void
  dispose(): void
}

interface GpuModel {
  vao: WebGLVertexArrayObject
  pos: WebGLBuffer
  nrm: WebGLBuffer
  parts: { material: Material; texture: WebGLTexture | null; ibo: WebGLBuffer; count: number }[]
}

export class ViewmodelRenderer implements PreviewRenderer {
  private gl: WebGL2RenderingContext
  private program: WebGLProgram
  private models = new Map<LoadedModel, GpuModel>()
  private loc: {
    pos: number
    normal: number
    uv: number
    tan: WebGLUniformLocation
    tex: WebGLUniformLocation
    hasTex: WebGLUniformLocation
    alphaTest: WebGLUniformLocation
    translucent: WebGLUniformLocation
  }

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: false })
    if (!gl) throw new Error("This browser can't draw WebGL 2")
    this.gl = gl
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "Shader error")
      return s
    }
    const program = gl.createProgram()!
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT))
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Link error")
    this.program = program
    this.loc = {
      pos: gl.getAttribLocation(program, "aPos"),
      normal: gl.getAttribLocation(program, "aNormal"),
      uv: gl.getAttribLocation(program, "aUv"),
      tan: gl.getUniformLocation(program, "uTan")!,
      tex: gl.getUniformLocation(program, "uTex")!,
      hasTex: gl.getUniformLocation(program, "uHasTex")!,
      alphaTest: gl.getUniformLocation(program, "uAlphaTest")!,
      translucent: gl.getUniformLocation(program, "uTranslucent")!,
    }
  }

  private upload(model: LoadedModel): GpuModel {
    const hit = this.models.get(model)
    if (hit) return hit
    const { gl, loc } = this
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    const buffer = (data: Float32Array, at: number, size: number, usage: number) => {
      const b = gl.createBuffer()!
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, data, usage)
      gl.enableVertexAttribArray(at)
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0)
      return b
    }
    const pos = buffer(new Float32Array(model.geo.positions.length), loc.pos, 3, gl.DYNAMIC_DRAW)
    const nrm = buffer(new Float32Array(model.geo.normals.length), loc.normal, 3, gl.DYNAMIC_DRAW)
    buffer(model.geo.uvs, loc.uv, 2, gl.STATIC_DRAW)
    gl.bindVertexArray(null)
    const textures = new Map<Material, WebGLTexture | null>()
    const parts = model.geo.parts.map((part) => {
      const material = model.materials[part.material] ?? { name: "", image: null, alphatest: false, translucent: false, additive: false, nocull: false, hidden: false }
      if (!textures.has(material)) textures.set(material, this.texture(material))
      const ibo = gl.createBuffer()!
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.indices, gl.STATIC_DRAW)
      return { material, texture: textures.get(material)!, ibo, count: part.indices.length }
    })
    const gpu = { vao, pos, nrm, parts }
    this.models.set(model, gpu)
    return gpu
  }

  private texture(material: Material) {
    const { gl } = this
    const image = material.image
    if (!image) return null
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, image.rgba)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
    const aniso = gl.getExtension("EXT_texture_filter_anisotropic")
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8)
    return tex
  }

  /** Frees a model's buffers and textures once it's no longer shown. */
  forget(model: LoadedModel) {
    const gpu = this.models.get(model)
    if (!gpu) return
    const { gl } = this
    gl.deleteVertexArray(gpu.vao)
    gl.deleteBuffer(gpu.pos)
    gl.deleteBuffer(gpu.nrm)
    for (const p of gpu.parts) {
      gl.deleteBuffer(p.ibo)
      if (p.texture) gl.deleteTexture(p.texture)
    }
    this.models.delete(model)
  }

  /**
   * Draws the models, their vertices skinned into view space. `hfov` is the
   * horizontal field of view in degrees.
   */
  draw(items: DrawItem[], hfov: number) {
    const { gl, loc } = this
    const canvas = gl.canvas as HTMLCanvasElement
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr))
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    gl.viewport(0, 0, w, h)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.useProgram(this.program)
    const tanX = Math.tan((hfov * Math.PI) / 360)
    gl.uniform2f(loc.tan, tanX, tanX / (w / h))
    gl.uniform1i(loc.tex, 0)
    gl.activeTexture(gl.TEXTURE0)

    const translucent: { additive: boolean; draw: () => void }[] = []
    for (const item of items) {
      const gpu = this.upload(item.model)
      gl.bindBuffer(gl.ARRAY_BUFFER, gpu.pos)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, item.positions)
      gl.bindBuffer(gl.ARRAY_BUFFER, gpu.nrm)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, item.normals)
      for (const part of gpu.parts) {
        if (part.material.hidden) continue
        const drawPart = () => {
          gl.bindVertexArray(gpu.vao)
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.ibo)
          gl.bindTexture(gl.TEXTURE_2D, part.texture)
          gl.uniform1i(loc.hasTex, part.texture ? 1 : 0)
          gl.uniform1i(loc.alphaTest, part.material.alphatest ? 1 : 0)
          gl.uniform1i(loc.translucent, part.material.translucent ? 1 : 0)
          gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, 0)
        }
        if (part.material.translucent) translucent.push({ additive: part.material.additive, draw: drawPart })
        else drawPart()
      }
    }
    if (translucent.length) {
      gl.enable(gl.BLEND)
      gl.depthMask(false)
      for (const { additive, draw } of translucent) {
        gl.blendFunc(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA)
        draw()
      }
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    }
    gl.bindVertexArray(null)
  }

  /** Frees everything. The context itself stays with its canvas, which may be drawn on again. */
  dispose() {
    for (const model of [...this.models.keys()]) this.forget(model)
    this.gl.deleteProgram(this.program)
  }
}
