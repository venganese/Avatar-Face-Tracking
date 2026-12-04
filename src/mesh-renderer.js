// Draws the face mesh: all the triangles between the dots, lit from above, with the
// skin texture stretched over them. WebGL when available; a canvas-2D fallback otherwise.
//
// Lighting: every frame we work out which way each part of the mesh faces (its normal)
// from the dots' 3D positions. A light shines from above and a little in front:
//   • parts facing down (under the nose, under cheekbones, below the lip, the jaw) → shadow
//   • parts facing up (nose bridge, cheek tops, upper lip) → highlight
//   • parts facing straight at the camera → the plain skin colour
// So when your cheeks lift in a smile or your jaw drops, the shadows move with them.

const LIGHT = normalize([0, -1, -0.85]); // from above (y is down) and from the viewer's side (z is away)
const FRONT = -LIGHT[2]; // how lit a surface facing the camera is

function normalize(v) {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
}

const VS = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute vec3 aNormal;
attribute float aEdge;
uniform vec2 uSize;
varying vec2 vUV;
varying vec3 vNormal;
varying float vEdge;
void main() {
  vUV = aUV;
  vNormal = aNormal;
  vEdge = aEdge;
  gl_Position = vec4(aPos.x / uSize.x * 2.0 - 1.0, 1.0 - aPos.y / uSize.y * 2.0, clamp(aPos.z * 0.25, -1.0, 1.0), 1.0);
}`;
const FS = `
precision mediump float;
uniform sampler2D uTex;
uniform vec3 uLight;
uniform float uFront;
uniform vec3 uShadowColor;
uniform float uShadow;
uniform float uHighlight;
varying vec2 vUV;
varying vec3 vNormal;
varying float vEdge;
void main() {
  vec3 n = normalize(vNormal);
  float lit = max(dot(n, uLight), 0.0);
  float shade = clamp((uFront - lit) / uFront, 0.0, 1.0);
  shade = shade * shade * (3.0 - 2.0 * shade) * uShadow * vEdge;
  float shine = clamp((lit - uFront) / (1.0 - uFront), 0.0, 1.0) * uHighlight * vEdge;
  // Premultiplied: shadow, with the highlight laid over it.
  vec4 light = vec4(uShadowColor * shade, shade);
  light = vec4(vec3(shine) + light.rgb * (1.0 - shine), shine + light.a * (1.0 - shine));
  vec4 tex = texture2D(uTex, vUV);
  vec4 c = tex + light * (1.0 - tex.a);
  if (c.a < 0.004) discard;
  gl_FragColor = c;
}`;

/** Per-dot normals from the mesh. Each triangle's normal is turned to face the camera, then averaged. */
export function computeNormals(pts, tris, n, depthScale) {
  const out = new Float32Array(n * 3);
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3;
    const b = tris[t + 1] * 3;
    const c = tris[t + 2] * 3;
    const ux = pts[b] - pts[a], uy = pts[b + 1] - pts[a + 1], uz = (pts[b + 2] - pts[a + 2]) * depthScale;
    const vx = pts[c] - pts[a], vy = pts[c + 1] - pts[a + 1], vz = (pts[c + 2] - pts[a + 2]) * depthScale;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    if (nz > 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    for (const i of [a, b, c]) {
      out[i] += nx;
      out[i + 1] += ny;
      out[i + 2] += nz;
    }
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1;
    out[i] /= l;
    out[i + 1] /= l;
    out[i + 2] /= l;
  }
  return out;
}

function hexToRgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

// ---- "Real shadows": shading taken from the camera picture of your face ----
//
// The mesh only knows where the dots are. Anything between them (a double chin, the dip
// between your eyes and nose, smile lines) is invisible to it, but the camera sees it as
// light and shadow on your skin. So each frame we:
//   1. crop the face from the camera and keep brightness only (no colour),
//   2. compare a lightly blurred copy with a heavily blurred one: their ratio is the LOCAL
//      shading (darker or brighter than the area around it), with the room's overall
//      lighting divided out,
//   3. map it onto the avatar through the same mesh, so it sticks to the right place.
// Eyes, mouth, brows and the face outline are masked out; the avatar draws those itself.
const CAM_VS = `
attribute vec3 aPos;
attribute vec2 aCamUV;
attribute float aMask;
uniform vec2 uSize;
varying vec2 vCamUV;
varying float vMask;
void main() {
  vCamUV = aCamUV;
  vMask = aMask;
  gl_Position = vec4(aPos.x / uSize.x * 2.0 - 1.0, 1.0 - aPos.y / uSize.y * 2.0, clamp(aPos.z * 0.25, -1.0, 1.0), 1.0);
}`;
const CAM_FS = `
precision mediump float;
uniform sampler2D uFine;
uniform sampler2D uCoarse;
uniform vec3 uShadowColor;
uniform float uStrength;
varying vec2 vCamUV;
varying float vMask;
float luma(vec4 c) { return dot(c.rgb, vec3(0.299, 0.587, 0.114)); }
void main() {
  float fine = luma(texture2D(uFine, vCamUV));
  float coarse = luma(texture2D(uCoarse, vCamUV));
  float d = clamp(fine / max(coarse, 0.04) - 1.0, -0.7, 0.7);
  float shade = clamp(-d * 2.2, 0.0, 1.0) * uStrength * vMask;
  float shine = clamp(d * 1.2, 0.0, 1.0) * uStrength * 0.6 * vMask;
  vec4 c = vec4(uShadowColor * shade, shade);
  c = vec4(vec3(shine) + c.rgb * (1.0 - shine), shine + c.a * (1.0 - shine));
  if (c.a < 0.004) discard;
  gl_FragColor = c;
}`;

const FINE_SIZE = 96; // camera crop resolution for shading: enough for shapes, too coarse for fine detail
const COARSE_SIZE = 10;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}

function createWebGL(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: true });
  if (!gl) return null;

  // Pass 1: skin texture + lighting from the mesh shape.
  const skin = program(gl, VS, FS);
  const sk = {
    aPos: gl.getAttribLocation(skin, 'aPos'),
    aUV: gl.getAttribLocation(skin, 'aUV'),
    aNormal: gl.getAttribLocation(skin, 'aNormal'),
    aEdge: gl.getAttribLocation(skin, 'aEdge'),
  };
  // Pass 2: real shadows from the camera.
  const cam = program(gl, CAM_VS, CAM_FS);
  const ck = {
    aPos: gl.getAttribLocation(cam, 'aPos'),
    aCamUV: gl.getAttribLocation(cam, 'aCamUV'),
    aMask: gl.getAttribLocation(cam, 'aMask'),
  };

  const buf = () => gl.createBuffer();
  const bufs = { pos: buf(), uv: buf(), normal: buf(), edge: buf(), camUV: buf(), mask: buf() };
  const idxBuf = buf();
  const skinTex = gl.createTexture();
  const fineTex = gl.createTexture();
  const coarseTex = gl.createTexture();
  let tris = new Uint16Array();
  let count = 0;
  let realStrength = 0;
  let cameraReady = false;
  let lighting = { shadowColor: '#000000', shadow: 0, highlight: 0 };

  // Small canvases for the camera crop.
  const fine = document.createElement('canvas');
  fine.width = fine.height = FINE_SIZE;
  const fineCtx = fine.getContext('2d', { willReadFrequently: false });
  const mid = document.createElement('canvas');
  mid.width = mid.height = 32;
  const midCtx = mid.getContext('2d');
  const coarse = document.createElement('canvas');
  coarse.width = coarse.height = COARSE_SIZE;
  const coarseCtx = coarse.getContext('2d');
  for (const c of [fineCtx, midCtx, coarseCtx]) {
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
  }

  for (const p of [skin, cam]) {
    gl.useProgram(p);
    gl.uniform2f(gl.getUniformLocation(p, 'uSize'), width, height);
  }
  gl.useProgram(skin);
  gl.uniform3fv(gl.getUniformLocation(skin, 'uLight'), LIGHT);
  gl.uniform1f(gl.getUniformLocation(skin, 'uFront'), FRONT);
  gl.uniform1i(gl.getUniformLocation(skin, 'uTex'), 0);
  gl.useProgram(cam);
  gl.uniform1i(gl.getUniformLocation(cam, 'uFine'), 1);
  gl.uniform1i(gl.getUniformLocation(cam, 'uCoarse'), 2);

  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const setTex = (unit, tex, image, mip) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  const data = (b, arr, usage = gl.STATIC_DRAW) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, arr, usage);
  };
  const attr = (loc, b, size) => {
    if (loc < 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  };
  const disableAll = () => {
    for (const loc of [...Object.values(sk), ...Object.values(ck)]) if (loc >= 0) gl.disableVertexAttribArray(loc);
  };

  return {
    kind: 'webgl',
    canvas,
    realShadows: true,
    setMesh(triangles) {
      tris = triangles;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW);
    },
    setTexture(image, uvs, edge, camMask) {
      count = uvs.length / 2;
      setTex(0, skinTex, image, true);
      data(bufs.uv, uvs);
      data(bufs.edge, edge ?? new Float32Array(count).fill(1));
      data(bufs.mask, camMask ?? new Float32Array(count));
    },
    /** @param {{ shadowColor: string, shadow: number, highlight: number }} l */
    setLighting(l) {
      lighting = l;
      gl.useProgram(skin);
      gl.uniform3fv(gl.getUniformLocation(skin, 'uShadowColor'), hexToRgb(l.shadowColor));
      gl.uniform1f(gl.getUniformLocation(skin, 'uShadow'), l.shadow);
      gl.uniform1f(gl.getUniformLocation(skin, 'uHighlight'), l.highlight);
      gl.useProgram(cam);
      gl.uniform3fv(gl.getUniformLocation(cam, 'uShadowColor'), hexToRgb(l.shadowColor));
    },
    /** 0 = off … 1 = full. */
    setRealShadows(strength) {
      realStrength = strength;
      gl.useProgram(cam);
      gl.uniform1f(gl.getUniformLocation(cam, 'uStrength'), strength);
      if (!strength) cameraReady = false;
    },
    /**
     * Grab this camera frame's shading. `camPts` are the mesh points found in THIS frame, in
     * video pixels ([x0, y0, x1, y1, …], unmirrored), so the shading lines up with the face.
     */
    updateCamera(video, camPts) {
      if (!realStrength || !camPts || camPts.length < count * 2 || !count) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < count; i++) {
        const x = camPts[i * 2];
        const y = camPts[i * 2 + 1];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      const size = Math.max(x1 - x0, y1 - y0) * 1.1;
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      const sx = cx - size / 2;
      const sy = cy - size / 2;
      fineCtx.drawImage(video, sx, sy, size, size, 0, 0, FINE_SIZE, FINE_SIZE);
      midCtx.drawImage(fine, 0, 0, 32, 32); // step down for a smoother heavy blur
      coarseCtx.drawImage(mid, 0, 0, COARSE_SIZE, COARSE_SIZE);
      setTex(1, fineTex, fine, false);
      setTex(2, coarseTex, coarse, false);
      const uv = new Float32Array(count * 2);
      for (let i = 0; i < count; i++) {
        uv[i * 2] = (camPts[i * 2] - sx) / size;
        uv[i * 2 + 1] = (camPts[i * 2 + 1] - sy) / size;
      }
      data(bufs.camUV, uv, gl.DYNAMIC_DRAW);
      cameraReady = true;
    },
    draw(pts, ied) {
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (!count || !tris.length) return;
      data(bufs.pos, pts, gl.DYNAMIC_DRAW);
      data(bufs.normal, computeNormals(pts, tris, count, ied * DEPTH_BOOST), gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);

      disableAll();
      gl.useProgram(skin);
      attr(sk.aPos, bufs.pos, 3);
      attr(sk.aUV, bufs.uv, 2);
      attr(sk.aNormal, bufs.normal, 3);
      attr(sk.aEdge, bufs.edge, 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, skinTex);
      gl.drawElements(gl.TRIANGLES, tris.length, gl.UNSIGNED_SHORT, 0);

      if (realStrength > 0 && cameraReady) {
        disableAll();
        gl.useProgram(cam);
        attr(ck.aPos, bufs.pos, 3);
        attr(ck.aCamUV, bufs.camUV, 2);
        attr(ck.aMask, bufs.mask, 1);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, fineTex);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, coarseTex);
        gl.drawElements(gl.TRIANGLES, tris.length, gl.UNSIGNED_SHORT, 0);
      }
    },
  };
}

// Depth from the face model is fairly flat; exaggerate it a little so shading reads at avatar size.
const DEPTH_BOOST = 1.4;

function create2D(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  let tris = new Uint16Array();
  let image = null;
  let uv = null;
  let edge = null;
  let lighting = { shadowColor: '#000000', shadow: 0, highlight: 0 };

  return {
    kind: '2d',
    canvas,
    setMesh(triangles) {
      tris = triangles;
    },
    setTexture(img, uvs, edgeWeights) {
      image = img;
      uv = Float32Array.from(uvs, (v, i) => v * (i % 2 ? img.height : img.width));
      edge = edgeWeights ?? new Float32Array(uvs.length / 2).fill(1);
    },
    setLighting(l) {
      lighting = l;
    },
    // Real shadows need per-pixel work: WebGL only.
    realShadows: false,
    setRealShadows() {},
    updateCamera() {},
    draw(pts, ied) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (!image) return;
      const normals = computeNormals(pts, tris, uv.length / 2, ied * DEPTH_BOOST);
      const [sr, sg, sb] = hexToRgb(lighting.shadowColor).map((v) => Math.round(v * 255));
      // Far triangles first, so the nose covers the far cheek when you turn.
      const order = [];
      for (let t = 0; t < tris.length; t += 3) {
        order.push([t, pts[tris[t] * 3 + 2] + pts[tris[t + 1] * 3 + 2] + pts[tris[t + 2] * 3 + 2]]);
      }
      order.sort((a, b) => b[1] - a[1]);
      for (const [t] of order) {
        const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
        const x0 = pts[a * 3], y0 = pts[a * 3 + 1], x1 = pts[b * 3], y1 = pts[b * 3 + 1], x2 = pts[c * 3], y2 = pts[c * 3 + 1];
        const u0 = uv[a * 2], v0 = uv[a * 2 + 1], u1 = uv[b * 2], v1 = uv[b * 2 + 1], u2 = uv[c * 2], v2 = uv[c * 2 + 1];
        const det = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
        if (Math.abs(det) < 1e-6) continue;
        const cx = (x0 + x1 + x2) / 3;
        const cy = (y0 + y1 + y2) / 3;
        const grow = (x, y) => {
          const dx = x - cx;
          const dy = y - cy;
          const len = Math.hypot(dx, dy) || 1;
          return [x + (dx / len) * 0.6, y + (dy / len) * 0.6];
        };
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(...grow(x0, y0));
        ctx.lineTo(...grow(x1, y1));
        ctx.lineTo(...grow(x2, y2));
        ctx.closePath();
        ctx.clip();
        // Flat-shaded light for this triangle.
        const nx = (normals[a * 3] + normals[b * 3] + normals[c * 3]) / 3;
        const ny = (normals[a * 3 + 1] + normals[b * 3 + 1] + normals[c * 3 + 1]) / 3;
        const nz = (normals[a * 3 + 2] + normals[b * 3 + 2] + normals[c * 3 + 2]) / 3;
        const lit = Math.max(0, (nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]) / (Math.hypot(nx, ny, nz) || 1));
        const e = (edge[a] + edge[b] + edge[c]) / 3;
        let s = Math.min(1, Math.max(0, (FRONT - lit) / FRONT));
        s = s * s * (3 - 2 * s) * lighting.shadow * e;
        const h = Math.min(1, Math.max(0, (lit - FRONT) / (1 - FRONT))) * lighting.highlight * e;
        if (s > 0.004) {
          ctx.fillStyle = `rgba(${sr},${sg},${sb},${s})`;
          ctx.fill();
        }
        if (h > 0.004) {
          ctx.fillStyle = `rgba(255,255,255,${h})`;
          ctx.fill();
        }
        // Texture.
        const ma = ((x1 - x0) * (v2 - v0) - (x2 - x0) * (v1 - v0)) / det;
        const mb = ((y1 - y0) * (v2 - v0) - (y2 - y0) * (v1 - v0)) / det;
        const mc = ((x2 - x0) * (u1 - u0) - (x1 - x0) * (u2 - u0)) / det;
        const md = ((y2 - y0) * (u1 - u0) - (y1 - y0) * (u2 - u0)) / det;
        ctx.setTransform(ma, mb, mc, md, x0 - ma * u0 - mc * v0, y0 - mb * u0 - md * v0);
        ctx.drawImage(image, 0, 0);
        ctx.restore();
      }
    },
  };
}

/** @param {'auto'|'webgl'|'2d'} prefer */
export function createMeshRenderer(width, height, prefer = 'auto') {
  if (prefer !== '2d') {
    try {
      const gl = createWebGL(width, height);
      if (gl) return gl;
    } catch (err) {
      console.warn('[avatar] WebGL unavailable, using canvas 2D', err);
    }
  }
  return create2D(width, height);
}
