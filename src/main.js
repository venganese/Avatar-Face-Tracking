// Demo page wiring. The reusable part lives in avatar-stream.js.

import { createAvatarStream } from './avatar-stream.js';
import { drawWaiting, drawBadge } from './avatars.js';
import { createPropRenderer } from './props3d.js';
import { startLoopbackCall } from './call-demo.js';

// If the browser mixes a cached older index.html with newer code (GitHub Pages caches for ~10 min), a control
// may be missing. Instead of crashing, stand in a hidden ticked checkbox and say the page needs a refresh.
let staleWarned = false;
const $ = (id) => {
  const el = document.getElementById(id);
  if (el) return el;
  console.warn(`[avatar] #${id} is missing from the page: the page is probably an older cached copy.`);
  if (!staleWarned) {
    staleWarned = true;
    queueMicrotask(() => {
      const st = document.getElementById('status');
      if (st) st.textContent = 'This page is partly out of date (cached). Refresh it (Ctrl+Shift+R, or close and reopen the tab on a phone).';
    });
  }
  const stand = document.createElement('input');
  stand.type = 'checkbox';
  stand.checked = true;
  stand.id = id;
  stand.hidden = true;
  document.body.append(stand);
  return stand;
};
const avatarCanvas = $('avatarCanvas');
const dotCanvas = $('dotCanvas');
const dotCtx = dotCanvas.getContext('2d');

let session = null;
let call = null;
let recorder = null;
const currentAvatar = 'blob';
let idleRunning = true;

// ---------- phones: start lighter ----------
// Real shadows upload the whole camera picture to the GPU every frame: noticeable on phones. Off by default
// there (you can still turn it on).
if (matchMedia('(pointer: coarse)').matches) {
  const rs = document.getElementById('realShadows');
  if (rs) rs.checked = false;
}

// ---------- what's worn on top (picked before starting) ----------

let previewR3d = null;
try {
  previewR3d = createPropRenderer(avatarCanvas.width, avatarCanvas.height);
} catch {
  /* 2D preview */
}

function currentAccessory() {
  return document.querySelector('input[name="accessory"]:checked')?.value ?? 'none';
}
try {
  const saved = localStorage.getItem('avatar-accessory');
  const input = saved && document.querySelector(`input[name="accessory"][value="${CSS.escape(saved)}"]`);
  if (input) input.checked = true;
} catch {
  /* storage unavailable: start with None */
}
for (const input of document.querySelectorAll('input[name="accessory"]')) {
  input.addEventListener('change', () => {
    try {
      localStorage.setItem('avatar-accessory', currentAccessory());
    } catch {
      /* fine */
    }
  });
}

// ---------- developer: record your tracking dots for testing (open the page with ?dev) ----------
// Saves the raw 478 dots (x, y, z numbers only, no camera picture) for 8 seconds as face-dots.json.
// Keep it private: it's the shape of your face. (.gitignore keeps face-dots*.json out of the repo.)

const devMode = new URLSearchParams(location.search).has('dev');
let dotRecording = null;
function recordResult(result, now, vw, vh) {
  if (!dotRecording) return;
  const lm = result?.faceLandmarks?.[0];
  dotRecording.frames.push({ t: Math.round(now - dotRecording.start), lm: lm ? lm.flatMap((p) => [+p.x.toFixed(5), +p.y.toFixed(5), +p.z.toFixed(5)]) : null });
  dotRecording.width = vw;
  dotRecording.height = vh;
  if (now - dotRecording.start > 8000) {
    const blob = new Blob([JSON.stringify(dotRecording)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'face-dots.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    dotRecording = null;
    const btn = document.getElementById('recordDots');
    if (btn) btn.textContent = 'Saved face-dots.json';
  }
}
{
  const btn = document.getElementById('recordDots');
  if (btn && devMode) {
    btn.hidden = false;
    btn.onclick = () => {
      dotRecording = { version: 1, start: performance.now(), frames: [] };
      btn.textContent = 'Recording… straight, turn left, turn right, brows up, mouth open';
    };
  }
}

// ---------- status ----------

function setStatus(message, kind = '') {
  const el = $('status');
  el.textContent = message;
  el.className = `status ${kind}`;
}

function explain(err) {
  switch (err?.name) {
    case 'NotAllowedError':
      return 'Camera permission was blocked. Allow it in the address bar, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera found. Plug one in and try again.';
    case 'NotReadableError':
      return 'Your camera is busy in another app. Close it there and try again.';
    case 'InsecureContextError':
      return 'Open this page from http://localhost or https:// (not file://) so the browser allows the camera.';
    case 'ModelLoadError':
      return `Couldn't load the face model: ${err.message}. Check your connection, or run scripts/vendor.sh to keep a local copy.`;
    default:
      return `Something went wrong: ${err?.message ?? err}`;
  }
}

// ---------- idle preview ----------

function idle(now) {
  if (!idleRunning) return;
  const ctx = avatarCanvas.getContext('2d');
  drawWaiting(ctx, avatarCanvas.width, avatarCanvas.height, currentAvatar, 'Press “Start camera”', now / 1000, currentAccessory(), previewR3d);
  if ($('badge').checked) drawBadge(ctx, avatarCanvas.width, avatarCanvas.height);
  requestAnimationFrame(idle);
}

// ---------- dots on the camera preview ----------

function drawDots(result, video) {
  if (!result) return;
  if (dotCanvas.width !== video.videoWidth) {
    dotCanvas.width = video.videoWidth;
    dotCanvas.height = video.videoHeight;
  }
  dotCtx.clearRect(0, 0, dotCanvas.width, dotCanvas.height);
  if (!$('showDots').checked) return;
  const points = result.faceLandmarks?.[0];
  if (!points) return;
  const r = Math.max(1.5, dotCanvas.width / 500);
  dotCtx.fillStyle = '#7dffb6';
  for (const p of points) dotCtx.fillRect(p.x * dotCanvas.width - r / 2, p.y * dotCanvas.height - r / 2, r, r);
}

// ---------- why is it slow? ----------

let slowSince = null;
let lastHint = 0;
/** Look at the numbers and say, in plain words, what's holding the frame rate back. */
function explainSpeed(f, info) {
  const now = performance.now();
  if (now - lastHint < 1000) return;
  lastHint = now;
  const hint = $('perfHint');
  const slow = f?.present && !info.calibrating && info.trackFps > 0 && info.trackFps < 24;
  if (!slow) {
    slowSince = null;
    hint.hidden = true;
    return;
  }
  slowSince ??= now;
  if (now - slowSince < 3000) return; // only once it's been slow for a few seconds
  let msg;
  if (info.delegate === 'CPU') {
    msg = 'The face model is running on your CPU, which is slow. Turn on "Use graphics acceleration when available" in your browser settings, then reload.';
  } else if (info.renderer === '2d') {
    msg = 'WebGL is turned off in this browser, so the avatar is drawn the slow way. Turn on graphics acceleration in your browser settings, then reload.';
  } else if (info.cameraFps && info.cameraFps < 22) {
    msg = `Your camera is only sending ${info.cameraFps} frames a second. That's usually low light: webcams slow down to take longer exposures. Add light in front of you (a lamp or a window), or check your camera app's settings for a low-light or frame-rate option.`;
  } else if (info.extrasMs > 12 && (realShadowStrength() > 0 || $('realMouth').checked)) {
    msg = `The camera-picture extras take ${info.extrasMs} ms per frame here (the face model takes ${info.detectMs} ms). Turn off Real shadows${$('realMouth').checked ? ' (and Real mouth if needed)' : ''} for more speed.`;
  } else if (info.detectMs > 30) {
    msg = `The face model takes ${info.detectMs} ms per frame on this device. That's the main limit here: close other heavy tabs or apps, and plug in if you're on battery (power saving slows the browser).`;
  } else if (info.drawMs > 25) {
    msg = `Drawing the avatar takes ${info.drawMs} ms per frame here. Try turning off Real shadows, and plug in if you're on battery.`;
  } else {
    msg = 'Tracking is slower than it should be. If you are on battery, plug in (power saving slows the browser), and close other tabs that use the camera or GPU.';
  }
  hint.textContent = `Running at ${info.trackFps} fps. ${msg}`;
  hint.hidden = false;
}

// ---------- start ----------

async function start() {
  $('startCam').disabled = true;
  try {
    session = await createAvatarStream({
      onResult: recordResult,
      canvas: avatarCanvas,
      video: $('camVideo'),
      avatar: currentAvatar,
      mirror: $('mirror').checked,
      badge: $('badge').checked,
      wireframe: $('showMesh').checked,
      shadows: $('shadows').checked,
      realShadows: realShadowStrength(),
      smoothness: Number($('smoothness').value) / 100,
      expressiveness: Number($('expressiveness').value),
      pattern: $('pattern').checked,
      ears: $('ears').checked,
      smoke: $('smoke').checked,
      realMouth: $('realMouth').checked,
      accessory: currentAccessory(),
      tracker: window.AVATAR_TEST_TRACKER, // only set by automated tests
      onStatus: (m) => setStatus(m),
      onFrame: (f, result, info) => {
        drawDots(result, $('camVideo'));
        $('renderMeta').textContent = info.delayMs
          ? `${info.delayIncludesCamera ? 'camera → avatar' : 'processing'} ${info.delayMs} ms`
          : '';
        $('renderMeta').title = info.delayIncludesCamera
          ? 'Time from the camera capturing a frame to the avatar being drawn from it.'
          : 'Time to track a frame and draw the avatar (this browser does not report camera capture times).';
        $('trackMeta').textContent = !f
          ? 'looking for your face…'
          : info.calibrating
            ? 'hold still, mouth closed…'
            : f.present
              ? `camera ${info.cameraFps || info.cameraFpsSetting || '?'} fps · tracking ${info.trackFps} fps · model ${info.detectMs} ms on ${info.delegate}${info.extrasMs > 2 ? ` + extras ${info.extrasMs} ms` : ''}`
              : 'no face found';
        explainSpeed(f, info);
      },
    });
  } catch (err) {
    console.error(err);
    setStatus(explain(err), 'error');
    $('startCam').disabled = false;
    return;
  }
  idleRunning = false;
  $('camPlaceholder').hidden = true;
  for (const id of ['recenter', 'record', 'call']) $(id).disabled = false;
  $('startButtons').hidden = true;
  window.avatarSession = session;
  if (!session.supportsRealShadows) {
    $('realShadows').checked = false;
    $('realShadows').disabled = $('realStrength').disabled = true;
    $('realShadows').parentElement.title = 'Real shadows need WebGL, which this browser has turned off.';
  }
}

// ---------- recording (for your reel) ----------

function pickMime() {
  const options = ['video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
  return options.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) ?? '';
}

function toggleRecording() {
  const btn = $('record');
  if (recorder) {
    recorder.stop();
    return;
  }
  const mimeType = pickMime();
  const chunks = [];
  recorder = new MediaRecorder(session.stream, mimeType ? { mimeType, videoBitsPerSecond: 8_000_000 } : undefined);
  const started = performance.now();
  const tick = setInterval(() => {
    const s = Math.floor((performance.now() - started) / 1000);
    btn.textContent = `■ Stop ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, 250);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    clearInterval(tick);
    const type = recorder.mimeType || 'video/webm';
    const blob = new Blob(chunks, { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `avatar-${currentAvatar}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${type.includes('mp4') ? 'mp4' : 'webm'}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    recorder = null;
    btn.textContent = '● Record clip';
    btn.classList.remove('recording');
    setStatus('Clip saved to your downloads.');
  };
  recorder.start(250);
  btn.classList.add('recording');
}

// ---------- test call ----------

async function toggleCall() {
  const btn = $('call');
  if (call) {
    call.stop();
    call = null;
    $('callPanel').hidden = true;
    btn.textContent = 'Start test call';
    return;
  }
  btn.disabled = true;
  $('callPanel').hidden = false;
  try {
    call = await startLoopbackCall(session.stream, $('remoteVideo'), {
      cameraTracks: session.camera?.getTracks() ?? [],
      onStats: (r) => {
        $('pTracks').textContent = r.audioSent ? 'avatar + voice' : 'avatar only';
        $('pCamera').textContent = String(r.cameraTracksSent);
        $('pRes').textContent = r.width ? `${r.width}×${r.height} · ${r.fps} fps` : 'connecting…';
        $('pRate').textContent = r.kbps ? `${(r.kbps / 1000).toFixed(1)} Mbps` : '–';
      },
    });
    btn.textContent = 'End test call';
    $('callPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    setStatus(`Test call failed: ${err.message}`, 'error');
    $('callPanel').hidden = true;
  }
  btn.disabled = false;
}

// ---------- wire up ----------

$('startCam').onclick = start;
$('recenter').onclick = () => {
  session?.recenter();
  setStatus('Recentering: look straight ahead with a relaxed face and your mouth closed.');
};
$('record').onclick = toggleRecording;
$('call').onclick = toggleCall;
$('mirror').onchange = (e) => {
  session?.setMirror(e.target.checked);
  $('camBox').classList.toggle('mirrored', e.target.checked);
};
$('badge').onchange = (e) => session?.setBadge(e.target.checked);
$('pattern').onchange = (e) => session?.setPattern(e.target.checked);
$('ears').onchange = (e) => session?.setEars(e.target.checked);
$('smoke').onchange = (e) => session?.setSmoke(e.target.checked);
$('realMouth').onchange = (e) => session?.setRealMouth(e.target.checked);
$('showMesh').onchange = (e) => session?.setWireframe(e.target.checked);
$('shadows').onchange = (e) => session?.setShadows(e.target.checked);
$('smoothness').oninput = (e) => session?.setSmoothness(Number(e.target.value) / 100);
$('expressiveness').oninput = (e) => {
  $('expressValue').textContent = `${Number(e.target.value).toFixed(1)}×`;
  session?.setExpressiveness(Number(e.target.value));
};
function realShadowStrength() {
  return $('realShadows').checked ? Number($('realStrength').value) / 100 : 0;
}
$('realShadows').onchange = $('realStrength').oninput = () => session?.setRealShadows(realShadowStrength());
$('hideCam').onchange = (e) => $('camBox').classList.toggle('hidden', e.target.checked);
$('showDots').onchange = () => dotCtx.clearRect(0, 0, dotCanvas.width, dotCanvas.height);

requestAnimationFrame(idle);
