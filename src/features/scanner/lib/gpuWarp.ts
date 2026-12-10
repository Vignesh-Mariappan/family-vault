/**
 * Perspective flattening on the GPU (WebGL), ~10-30x faster than the
 * JavaScript loop in geometry.ts. Same maths: the fragment shader applies the
 * unit-square-to-quad homography and samples bilinearly, so results match
 * warpPerspective within rounding. Returns null whenever WebGL can't do the
 * job (unsupported, too-large texture, lost context); callers then fall back
 * to the JavaScript warp.
 */
import { squareToQuad, type Quad } from "./geometry";

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

const VERTEX = `
attribute vec2 pos;
varying vec2 uv;
void main() {
  uv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

// uv runs bottom-up in GL; v = 1 - uv.y puts the document's top at the image top.
const FRAGMENT = `
precision highp float;
varying vec2 uv;
uniform sampler2D src;
uniform vec2 srcSize;
uniform vec3 row0;
uniform vec3 row1;
uniform vec3 row2;
void main() {
  vec3 p = vec3(uv.x, 1.0 - uv.y, 1.0);
  float w = dot(row2, p);
  vec2 s = vec2(dot(row0, p), dot(row1, p)) / w;
  // s is in source pixels with pixel centres at integers; texture coords put centres at +0.5.
  gl_FragColor = vec4(texture2D(src, (clamp(s, vec2(0.0), srcSize - 1.0) + 0.5) / srcSize).rgb, 1.0);
}`;

const newCanvas = (width: number, height: number): AnyCanvas => {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

const compile = (gl: WebGLRenderingContext, type: number, code: string) => {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, code);
  gl.compileShader(shader);
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
};

/** Decided on first use: false after a failure, or when WebGL is software-emulated (slower than JS). */
let gpuUsable: boolean | null = null;

const isSoftwareRenderer = (gl: WebGLRenderingContext) => {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
  return /swiftshader|llvmpipe|software|basic render/i.test(renderer);
};

/** The flattened page as a 2D canvas, or null if the GPU path isn't available. */
export function warpOnGpu(source: AnyCanvas, quad: Quad, width: number, height: number): AnyCanvas | null {
  if (gpuUsable === false) return null;
  const result = warp(source, quad, width, height);
  if (!result) gpuUsable = false; // don't pay for a failing attempt on every page
  else gpuUsable = true;
  return result;
}

function warp(source: AnyCanvas, quad: Quad, width: number, height: number): AnyCanvas | null {
  let canvas: AnyCanvas | null = null;
  try {
    canvas = newCanvas(width, height);
    const gl = canvas.getContext("webgl", {
      premultipliedAlpha: false,
      preserveDrawingBuffer: true, // the result is read after drawing
      antialias: false,
    }) as WebGLRenderingContext | null;
    if (!gl) return null;
    if (gpuUsable === null && isSoftwareRenderer(gl)) {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      return null;
    }
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const maxViewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    if (source.width > maxSize || source.height > maxSize || width > maxViewport[0] || height > maxViewport[1]) return null;
    // Mobile GPUs without highp in fragment shaders would sample visibly off on big images.
    const highp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
    if (!highp || highp.precision < 23) return null;

    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    const program = gl.createProgram();
    if (!vs || !fs || !program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, "pos");
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);

    // Same convention as warpPerspective: corners in pixel-centre coordinates.
    const quadPx = quad.map((p) => ({ x: p.x * source.width - 0.5, y: p.y * source.height - 0.5 })) as Quad;
    const { a, b, c, d, e, f, g, h } = squareToQuad(quadPx);
    gl.uniform1i(gl.getUniformLocation(program, "src"), 0);
    gl.uniform2f(gl.getUniformLocation(program, "srcSize"), source.width, source.height);
    gl.uniform3f(gl.getUniformLocation(program, "row0"), a, b, c);
    gl.uniform3f(gl.getUniformLocation(program, "row1"), d, e, f);
    gl.uniform3f(gl.getUniformLocation(program, "row2"), g, h, 1);

    gl.viewport(0, 0, width, height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) return null;

    // Copy into a plain 2D canvas and free the GL context right away:
    // browsers allow only a handful of live WebGL contexts.
    const result = newCanvas(width, height);
    const ctx = result.getContext("2d") as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!ctx) return null;
    ctx.drawImage(canvas, 0, 0);
    gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return result;
  } catch {
    return null;
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
