// Where the face- and hand-tracking models and the library come from.
//
// By default they load once from public CDNs. Run `sh scripts/vendor.sh` to
// download them into ./vendor; the app then uses those local copies and makes
// no third-party requests at all.
//
// Either way, camera frames are processed inside the browser tab and never
// uploaded anywhere.

export const MEDIAPIPE_VERSION = '0.10.14';

const CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}`;

export const REMOTE = {
  bundleUrls: [`${CDN}/vision_bundle.mjs`, `${CDN}/+esm`],
  wasmBase: `${CDN}/wasm`,
  model:
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  handModel:
    'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
};

export const LOCAL = {
  bundleUrls: [new URL('../vendor/vision_bundle.mjs', import.meta.url).href],
  wasmBase: new URL('../vendor/wasm', import.meta.url).href,
  model: new URL('../vendor/face_landmarker.task', import.meta.url).href,
  handModel: new URL('../vendor/hand_landmarker.task', import.meta.url).href,
};
