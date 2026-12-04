#!/bin/sh
# Download the face model and MediaPipe library into ./vendor so the app makes
# no third-party requests. The app picks these up automatically.
set -e

VERSION=0.10.14
CDN="https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@$VERSION"
MODEL="https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"

cd "$(dirname "$0")/.."
mkdir -p vendor/wasm

echo "Downloading MediaPipe Tasks Vision $VERSION…"
curl -fL --progress-bar -o vendor/vision_bundle.mjs "$CDN/vision_bundle.mjs"
for f in vision_wasm_internal.js vision_wasm_internal.wasm vision_wasm_nosimd_internal.js vision_wasm_nosimd_internal.wasm; do
  curl -fL --progress-bar -o "vendor/wasm/$f" "$CDN/wasm/$f"
done

echo "Downloading the face model…"
curl -fL --progress-bar -o vendor/face_landmarker.task "$MODEL"

echo "Downloading the hand model…"
curl -fL --progress-bar -o vendor/hand_landmarker.task "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"

echo "Done. Everything now loads from ./vendor."
