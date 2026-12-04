// Thin wrapper around MediaPipe Face Landmarker.
// Input: a <video> element. Output per frame: 478 face dots (x, y, depth).
// We also read the model's own lists of which dots form the mesh, lips, eyes, brows
// and face outline, so nothing here depends on remembering dot numbers.

import { LOCAL, REMOTE } from './config.js';

async function exists(url) {
  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}

async function importFirst(urls) {
  let lastError;
  for (const url of urls) {
    try {
      const mod = await import(url);
      const ns = mod.FaceLandmarker ? mod : mod.default;
      if (ns?.FaceLandmarker && ns?.FilesetResolver) return ns;
    } catch (err) {
      lastError = err;
    }
  }
  const error = new Error(`Could not load MediaPipe (${lastError?.message ?? 'missing exports'})`);
  error.name = 'ModelLoadError';
  throw error;
}

export async function createFaceTracker({ onStatus = () => {}, hands = false } = {}) {
  const useLocal = await exists(LOCAL.model);
  const source = useLocal ? LOCAL : REMOTE;
  onStatus(useLocal ? 'Loading the face model from ./vendor…' : 'Loading the face model (one-time download)…');

  const { FaceLandmarker, HandLandmarker, FilesetResolver } = await importFirst(source.bundleUrls);

  let landmarker;
  let handLandmarker = null;
  let delegate = 'GPU';
  let fileset;
  try {
    fileset = await FilesetResolver.forVisionTasks(source.wasmBase);
    const make = (delegate) =>
      FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: source.model, delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: false, // we follow the dots, not summary scores
        outputFacialTransformationMatrixes: false,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      landmarker = await make('GPU');
    } catch (err) {
      console.warn('[avatar] GPU delegate unavailable, falling back to CPU', err);
      landmarker = await make('CPU');
      delegate = 'CPU';
    }
  } catch (err) {
    const error = new Error(`Could not start the face model (${err?.message ?? err})`);
    error.name = 'ModelLoadError';
    throw error;
  }

  // Hands (optional): 21 dots per hand. If the hand model can't load, the face still works.
  if (hands && HandLandmarker) {
    onStatus('Loading the hand model…');
    try {
      handLandmarker = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: source.handModel, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    } catch (err) {
      console.warn('[avatar] hand model unavailable; continuing without hands', err);
    }
  }

  const L = FaceLandmarker;
  const connections = {
    tesselation: L.FACE_LANDMARKS_TESSELATION,
    faceOval: L.FACE_LANDMARKS_FACE_OVAL,
    lips: L.FACE_LANDMARKS_LIPS,
    leftEye: L.FACE_LANDMARKS_LEFT_EYE,
    rightEye: L.FACE_LANDMARKS_RIGHT_EYE,
    leftEyebrow: L.FACE_LANDMARKS_LEFT_EYEBROW,
    rightEyebrow: L.FACE_LANDMARKS_RIGHT_EYEBROW,
    leftIris: L.FACE_LANDMARKS_LEFT_IRIS,
    rightIris: L.FACE_LANDMARKS_RIGHT_IRIS,
  };

  let lastTimestamp = 0;
  let lastHandTimestamp = 0;
  return {
    source: useLocal ? 'local' : 'cdn',
    connections,
    /** 'GPU' or 'CPU'. CPU is noticeably slower (more delay). */
    delegate,
    detect(video, now) {
      // MediaPipe needs strictly increasing timestamps.
      const ts = Math.max(Math.round(now), lastTimestamp + 1);
      lastTimestamp = ts;
      return landmarker.detectForVideo(video, ts);
    },
    /** True when the hand model loaded. */
    hasHands: Boolean(handLandmarker),
    handConnections: HandLandmarker?.HAND_CONNECTIONS ?? [],
    /** { landmarks: [[21 × {x, y, z}], …], handedness: [[{ categoryName }], …] } */
    detectHands(video, now) {
      if (!handLandmarker) return null;
      const ts = Math.max(Math.round(now), lastHandTimestamp + 1);
      lastHandTimestamp = ts;
      return handLandmarker.detectForVideo(video, ts);
    },
    close() {
      landmarker.close();
      handLandmarker?.close();
    },
  };
}
