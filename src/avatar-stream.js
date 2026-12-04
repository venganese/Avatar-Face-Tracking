// Public API: camera in, avatar MediaStream out.
//
//   import { createAvatarStream } from './src/avatar-stream.js';
//   const avatar = await createAvatarStream();
//   for (const track of avatar.stream.getTracks()) peerConnection.addTrack(track, avatar.stream);
//
// The camera track stays inside this function. Only the avatar video leaves (plus your
// mic, passed straight through for the call; it's never analysed).

import { createFaceTracker } from './tracker.js';
import { buildTopology, addSkirt, extendWithSkirt } from './topology.js';
import { FaceRig } from './face-rig.js';
import { createMeshRenderer } from './mesh-renderer.js';
import { drawAvatarFrame, paintSkin, SKINS } from './avatars.js';
import { Smoke } from './smoke.js';
import { RealMouth } from './real-mouth.js';
import { hairHeadroom, createHairRenderer } from './hair3d.js';

/**
 * @param {object} [options]
 * @param {string} [options.avatar='blob']       skin id (see SKINS in avatars.js)
 * @param {number} [options.width=1280]
 * @param {number} [options.height=720]
 * @param {number} [options.fps=60]           max frame rate of the avatar video
 * @param {number} [options.smoothness=0.35]  0 = least delay (a little jitter) … 1 = smoothest
 * @param {boolean} [options.pattern=true]     painted dark-red pattern on the face
 * @param {boolean} [options.ears=true]        cartoon ears (invented: the face model has no ear dots)
 * @param {boolean} [options.smoke=true]       smoke rising off the mask's border, drifting backward
 * @param {string}  [options.hair='none']      3D hairstyle, chosen before starting (see HAIRSTYLES in hair3d.js): 'none' | 'spiky' | 'quiff' | 'curls' | 'afro' | 'topknot' | 'spacebuns' | 'mohawk' | 'long' | 'bob' | 'braids'
 * @param {number}  [options.hairOverlap=0.1] how far the hair comes down over the forehead, as a fraction of
 *                                            the forehead (border line → brows). 0 = hair only outside the border
 * @param {boolean} [options.realMouth=true]   show your real mouth (teeth, tongue) through the avatar's mouth, cartoon-filtered
 * @param {number} [options.expressiveness=2.5]  1 = your real movements; higher amplifies expressions (brows most)
 * @param {number} [options.padding=0.25]     margin between your face outline and the avatar's border, in inches
 *        (measured with your own face: the distance between your eye centres is ~2.5 inches on most adults)
 * @param {boolean} [options.mirror=true]        draw like a selfie camera
 * @param {boolean} [options.badge=true]         "AVATAR ON" pill in the corner
 * @param {boolean} [options.wireframe=false]    draw the 478-dot mesh over the avatar
 * @param {boolean} [options.shadows=true]       light the face from above, from the mesh's 3D shape
 * @param {number} [options.realShadows=0]       0..1: add your face's real shading from the camera (double chin,
 *        eye sockets, smile lines). Off by default: it reveals more of your real face. WebGL only.
 * @param {boolean} [options.audio=true]         add your mic to `stream` (passed through, not analysed)
 * @param {'auto'|'webgl'|'2d'} [options.renderer='auto']
 * @param {MediaStream} [options.cameraStream]   your own camera stream (else we ask for one)
 * @param {MediaStream} [options.micStream]      your own mic stream
 * @param {HTMLVideoElement} [options.video]     where to play the camera (else hidden)
 * @param {HTMLCanvasElement} [options.canvas]   where to draw (else created)
 * @param {object} [options.tracker]             advanced: your own dot source
 *        ({ connections, detect(video, now) → { faceLandmarks: [[{x,y,z}…]] }, close() })
 * @param {(msg:string)=>void} [options.onStatus]
 * @param {(result:object, now:number, videoWidth:number, videoHeight:number)=>void} [options.onResult]  every tracking result (raw dots)
 * @param {(frame:object|null, result:object|null, info:object)=>void} [options.onFrame]
 */
export async function createAvatarStream(options = {}) {
  const {
    avatar = 'blob',
    width = 1280,
    height = 720,
    fps = 60,
    smoothness = 0.35,
    expressiveness = 2.5,
    pattern = true,
    ears = true,
    smoke = true,
    realMouth = true,
    hair = 'none',
    hairOverlap = 0.1,
    padding = 0.25,
    mirror = true,
    badge = true,
    wireframe = false,
    shadows = true,
    realShadows = 0,
    audio = true,
    renderer = 'auto',
    onStatus = () => {},
    onFrame,
    onResult,
  } = options;

  if (!window.isSecureContext) {
    const err = new Error('Camera needs https:// or http://localhost');
    err.name = 'InsecureContextError';
    throw err;
  }

  const canvas = options.canvas ?? document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const ownsCamera = !options.cameraStream;
  const ownsMic = !options.micStream;
  let camera = null;
  let mic = null;
  let tracker = null;
  const cleanup = () => {
    if (camera && ownsCamera) camera.getTracks().forEach((t) => t.stop());
    if (mic && ownsMic) mic.getTracks().forEach((t) => t.stop());
  };

  const video = options.video ?? document.createElement('video');
  try {
    onStatus('Asking for the camera…');
    camera =
      options.cameraStream ??
      (await navigator.mediaDevices.getUserMedia({
        // 60 fps halves the wait between camera frames; 640×480 is plenty (the model works at 256×256).
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 }, facingMode: 'user' },
        audio: false,
      }));
    video.muted = true;
    video.playsInline = true;
    video.srcObject = camera;
    await video.play();

    if (audio) {
      try {
        mic =
          options.micStream ??
          (await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false,
          }));
      } catch (err) {
        console.warn('[avatar] no mic; the avatar video will be silent', err);
      }
    }

    tracker = options.tracker ?? (await createFaceTracker({ onStatus }));
  } catch (err) {
    cleanup();
    throw err;
  }

  const topo = addSkirt(buildTopology(tracker.connections));
  const rig = new FaceRig(topo, { mirror, smoothness, expressiveness });
  const mesh = createMeshRenderer(width, height, renderer);
  mesh.setMesh(topo.meshTriangles);
  const texture = document.createElement('canvas');

  let avatarId = avatar;
  let painted = { avatar: null, version: -1 };
  let showBadge = badge;
  let showWire = wireframe;
  let showShadows = shadows;
  let realStrength = realShadows;
  let paddingInches = padding;
  const HAIR_MARGIN_INCHES = 0.25;
  let showPattern = pattern;
  let showEars = ears;
  let showSmoke = smoke;
  const smokeFx = new Smoke();
  let showRealMouth = realMouth;
  let hairStyle = hair;
  let hairRenderer = null;
  try {
    hairRenderer = createHairRenderer(width, height);
  } catch (err) {
    console.warn('[avatar] 3D hair unavailable', err);
  }
  const mouthFx = new RealMouth();
  const EYE_DISTANCE_INCHES = 2.5;
  let appliedReal = -1;
  const applyLighting = () => {
    const st = (SKINS[avatarId] ?? SKINS.blob).style;
    mesh.setLighting({ shadowColor: st.shadow, shadow: showShadows ? st.shade : 0, highlight: showShadows ? st.shine : 0 });
  };
  let running = true;
  let lastVideoTime = -1;
  let lastResult = null;
  let fresh = false;
  let timer = 0;
  let lastVfc = -Infinity;
  const counters = { renders: 0, detections: 0, since: performance.now(), renderFps: 0, trackFps: 0 };
  const timing = { detectMs: 0, drawMs: 0, latencyMs: 0, capturedAt: null, fromCamera: false };
  // How many frames the camera itself delivers (independent of how many we manage to track).
  const cam = { presented: null, since: performance.now(), fps: 0 };

  /** Track one camera frame: find the dots, update the rig, grab real shadows. */
  function track(now, captureTime) {
    lastVideoTime = video.currentTime;
    const t0 = performance.now();
    try {
      lastResult = tracker.detect(video, now);
      rig.update(lastResult, now, video.videoWidth, video.videoHeight);
      onResult?.(lastResult, now, video.videoWidth, video.videoHeight);
      const lm = lastResult?.faceLandmarks?.[0];
      if (lm && showRealMouth) mouthFx.grab(video, lm, topo, performance.now());
      if (lm && realStrength > 0) {
        const px = new Float32Array(topo.pointCount * 2);
        for (let i = 0; i < topo.pointCount; i++) {
          px[i * 2] = lm[i].x * video.videoWidth;
          px[i * 2 + 1] = lm[i].y * video.videoHeight;
        }
        mesh.updateCamera(video, extendWithSkirt(px, 2, topo));
      }
      counters.detections++;
      fresh = true;
    } catch (err) {
      console.error('[avatar] tracking error', err);
    }
    const ms = performance.now() - t0;
    timing.detectMs = timing.detectMs ? timing.detectMs * 0.9 + ms * 0.1 : ms;
    // When the browser tells us when the camera captured the frame, we can measure the whole delay.
    timing.fromCamera = typeof captureTime === 'number' && captureTime > 0;
    timing.capturedAt = timing.fromCamera ? captureTime : t0;
  }

  // Track each camera frame the moment it arrives (instead of waiting for the next screen refresh).
  const canVfc = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
  function onVideoFrame(now, meta) {
    if (!running) return;
    lastVfc = performance.now();
    if (typeof meta?.presentedFrames === 'number') {
      if (cam.presented === null) cam.presented = meta.presentedFrames;
      const secs = (lastVfc - cam.since) / 1000;
      if (secs >= 1) {
        cam.fps = Math.round((meta.presentedFrames - cam.presented) / secs);
        cam.presented = meta.presentedFrames;
        cam.since = lastVfc;
      }
    }
    if (video.currentTime !== lastVideoTime) track(performance.now(), meta?.captureTime);
    video.requestVideoFrameCallback(onVideoFrame);
  }
  if (canVfc) video.requestVideoFrameCallback(onVideoFrame);

  function frame(now) {
    if (!running) return;
    // Fallback: no per-frame callback (older browser, or a hidden <video> the browser stops presenting).
    if ((!canVfc || performance.now() - lastVfc > 300) && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
      track(now);
    }
    const drewNewFrame = fresh;
    fresh = false;

    // With a hairstyle, an extra 0.25 in margin between the face and the black line: the sideburns live in it.
    const padIn = paddingInches + (hairRenderer && hairStyle !== 'none' ? HAIR_MARGIN_INCHES : 0);
    const f = rig.frame(width, height, padIn / EYE_DISTANCE_INCHES, hairHeadroom(hairStyle));
    if (f) f.meshPts = extendWithSkirt(f.pts, 3, topo);
    // (Re)paint the skin when the avatar changes or a new neutral face was captured.
    if (f?.reference && (painted.avatar !== avatarId || painted.version !== f.referenceVersion || painted.pattern !== showPattern)) {
      const { uvs, edge, camMask } = paintSkin(avatarId, f.reference, topo, texture, { pattern: showPattern });
      mesh.setTexture(texture, uvs, edge, camMask);
      applyLighting();
      painted = { avatar: avatarId, version: f.referenceVersion, pattern: showPattern };
    }
    // Real shadows only while your face is actually there (not while the avatar sleeps).
    const wantReal = f?.present ? realStrength : 0;
    if (wantReal !== appliedReal) {
      mesh.setRealShadows(wantReal);
      appliedReal = wantReal;
    }
    const d0 = performance.now();
    drawAvatarFrame(ctx, width, height, f, now / 1000, avatarId, topo, mesh, { badge: showBadge, wireframe: showWire, padding: padIn / EYE_DISTANCE_INCHES, ears: showEars, pattern: showPattern, smoke: showSmoke ? smokeFx : null, mouth: showRealMouth ? mouthFx : null, hair: hairRenderer ? { id: hairStyle, renderer: hairRenderer, overlap: hairOverlap } : null });
    const dms = performance.now() - d0;
    timing.drawMs = timing.drawMs ? timing.drawMs * 0.9 + dms * 0.1 : dms;
    if (drewNewFrame && timing.capturedAt !== null) {
      const ms = performance.now() - timing.capturedAt;
      timing.latencyMs = timing.latencyMs ? timing.latencyMs * 0.9 + ms * 0.1 : ms;
    }

    counters.renders++;
    if (now - counters.since > 1000) {
      const secs = (now - counters.since) / 1000;
      counters.renderFps = Math.round(counters.renders / secs);
      counters.trackFps = Math.round(counters.detections / secs);
      counters.renders = counters.detections = 0;
      counters.since = now;
    }
    onFrame?.(f, drewNewFrame ? lastResult : null, {
      renderFps: counters.renderFps,
      trackFps: counters.trackFps,
      calibrating: rig.calibrating,
      dots: topo.pointCount,
      triangles: topo.triangles.length / 3,
      renderer: mesh.kind,
      delegate: tracker.delegate ?? 'custom',
      detectMs: Math.round(timing.detectMs),
      drawMs: Math.round(timing.drawMs),
      /** Frames per second the camera actually delivers (0 if the browser can't tell). */
      cameraFps: cam.fps,
      /** Frame rate the camera agreed to when it was opened. */
      cameraFpsSetting: Math.round(camera.getVideoTracks()[0]?.getSettings?.().frameRate ?? 0),
      /** Camera capture → avatar drawn, when the browser reports capture times; else processing only. */
      delayMs: Math.round(timing.latencyMs),
      delayIncludesCamera: timing.fromCamera,
    });
    schedule();
  }

  function schedule() {
    // rAF pauses in background tabs; fall back to a timer so a call doesn't freeze.
    if (document.hidden) timer = setTimeout(() => frame(performance.now()), 1000 / 30);
    else requestAnimationFrame(frame);
  }
  schedule();

  const stream = canvas.captureStream(fps);
  if (mic) for (const track of mic.getAudioTracks()) stream.addTrack(track);
  onStatus('Tracking. Your camera never leaves this tab.');

  return {
    /** The avatar video (+ your mic if audio is on). Send this instead of the camera. */
    stream,
    canvas,
    /** The raw camera stream. Keep it local. */
    camera,
    mic,
    video,
    topology: topo,
    renderer: mesh.kind,
    get avatar() {
      return avatarId;
    },
    setAvatar(id) {
      avatarId = id;
    },
    setMirror(on) {
      rig.setMirror(on);
    },
    setBadge(on) {
      showBadge = on;
    },
    /** Margin around your face outline, in inches (0 = border right on your face outline). */
    setPadding(inches) {
      paddingInches = Math.max(0, inches);
    },
    setEars(on) {
      showEars = on;
    },
    /** Your real mouth (cartoon-filtered) through the avatar's mouth, or drawn cartoon teeth. */
    setRealMouth(on) {
      showRealMouth = on;
      if (!on) mouthFx.reset();
    },
    /** Change hairstyle (the demo page only lets you pick before starting). */
    setHair(id) {
      hairStyle = id;
    },
    /** False if WebGL is off (no 3D hair). */
    get supportsHair() {
      return Boolean(hairRenderer);
    },
    /** Smoke off the border on or off. */
    setSmoke(on) {
      showSmoke = on;
      if (!on) smokeFx.reset();
    },
    /** The painted face pattern on or off. */
    setPattern(on) {
      showPattern = on;
    },
    /** 1 = your real movements … 3 = very cartoony. */
    setExpressiveness(e) {
      rig.setExpressiveness(e);
    },
    /** 0 = least delay … 1 = smoothest. */
    setSmoothness(s) {
      rig.setSmoothness(s);
    },
    setWireframe(on) {
      showWire = on;
    },
    setShadows(on) {
      showShadows = on;
      applyLighting();
    },
    /** 0..1. Real shading from the camera; 0 turns it off. */
    setRealShadows(strength) {
      realStrength = strength;
    },
    /** False when the browser has no WebGL (real shadows need it). */
    get supportsRealShadows() {
      return mesh.realShadows;
    },
    /** Look straight ahead with a relaxed face and your mouth closed, then call this. */
    recenter() {
      rig.recenter();
    },
    stop() {
      running = false;
      clearTimeout(timer);
      stream.getVideoTracks().forEach((t) => t.stop());
      cleanup();
      tracker?.close?.();
    },
  };
}
