# Avatar Face Tracking

**Be on camera without showing your face.** Your expressions go out. Your face stays home.

A small, dependency-free web app (and a drop-in module) that turns your webcam into a live cartoon avatar.
The avatar doesn't guess your expression from a few summary numbers: **every one of the 478 dots the face model
finds on your face moves it**. When you talk, its mouth is your mouth. When you raise one eyebrow, that brow goes up.

Lots of people don't want their face on a call or a stream: a bad hair day, a messy room, or just shyness.
They still want to laugh, frown and react. This lets them.

## Try it

```bash
git clone https://github.com/<you>/avatar-face-tracking
cd avatar-face-tracking
python3 -m http.server 8080      # or: npm start
```

Open **http://localhost:8080** and press **Start camera**. Hold still with your mouth closed for half a second while
it captures your neutral face.

The camera only works on `http://localhost` or `https://`, not when you open `index.html` as a file.

What's on the page:

- **Your camera**, with all 478 dots drawn on your face. Only you see this panel.
- **What your app sends**: the avatar, a vermillion (sunset red) cartoon mask with ears, smoke rising off its border and a faint dark-red painted pattern, on a dark grey background.
- **Show the mesh**: draws the dots and the ~900 triangles between them over the avatar, so you can see what's driving it.
- **Shadows**: turns the lighting on and off.
- **Real shadows** + slider: your face's real shading from the camera (see step 5). On at 30% on this page.
- **Start test call**: a real WebRTC call between two peers in the same tab. It shows what the other person receives, and counts **camera tracks sent: 0**.
- **Record clip**: saves the avatar video (with your mic) to your downloads.

## How it works: follow every dot

```
 webcam ──► Face Landmarker (in the browser) ──► 478 dots (x, y, depth) per frame
                                                        │
              face-rig.js: split into head pose + face shape, smooth every dot, frame it
                                                        │
   ┌────────────────────────────┬───────────────────────┴──────────────┬──────────────────────────┐
   mesh of ~900 triangles        lips: inner + outer outline              eyes, irises, brows         face outline
   with the skin painted on      → the mouth opening, teeth, tongue       → lids, pupils, brows       → head silhouette
   (mesh-renderer.js)            (lipsync.js)                             (avatars.js)                (avatars.js)
                                                        │
                                  canvas.captureStream() ──► your call / stream
```

1. **Find the dots.** [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker)
   runs in the tab (WebAssembly + GPU) and gives 478 dots per frame. Its own connection lists tell us which dots form
   the mesh triangles, the lips, eyes, irises, brows and the face outline (`topology.js`), so no dot numbers are hard-coded.
2. **Follow them.** `face-rig.js` separates where your head is (eye positions, distance, tilt) from the shape of your
   face (every dot in "face space"). Both are smoothed with a [One Euro filter](https://gery.casiez.net/1euro/): steady
   when you're still, fast when you move, so lips keep up with speech. Then the face is re-assembled in the middle of the
   avatar frame, with tilt, turns and leaning in all kept.
3. **Skin the mesh.** When you start, the app captures your neutral face and paints the avatar's skin details (lip
   colour, nose) on a texture laid out like it. Every frame, that texture is stretched over all the mesh
   triangles, so it moves with every dot.
4. **Light it from above.** Every frame, the dots' 3D positions tell us which way each part of the face points.
   A light shines from above: parts facing down (under the nose, under the cheekbones, below the lip, the jaw) fall
   into shadow, and parts facing up (nose bridge, cheek tops) catch a highlight. When your cheeks lift in a smile or
   your jaw drops, the shadows move with them. Shading fades out towards the face outline so it blends into the head.
5. **Add your real shadows (optional).** The dots can't see what's *between* them: a double chin, the dip between
   your eyes and nose, smile lines. The camera can, as light and shadow on your skin. So each frame the app crops your
   face, keeps brightness only (no colour), and compares a lightly blurred copy with a heavily blurred one. Their ratio
   is the local shading, with the room's overall lighting divided out. That shading is laid onto the avatar through
   the same mesh, so it sticks to the right place as you move. That's how a cleft chin, a double chin or the depth
   between your eyes and nose shows up even though no dot sits there. Eyes, brows and the mouth opening are masked out
   (the avatar draws those). Everything stays inside your face outline; under the chin it works right up to the jawline.
6. **Draw the features from their dots.**
   - **Mouth:** the opening *is* your inner-lip outline. Through it you see your **real mouth** (teeth, tongue) from the
     camera, cut out small (80 px wide), flattened into four tone bands with stronger colour (a cartoon filter), its
     darkest band turned into the avatar's mouth colour, and fitted onto the avatar's lips. Only what's between your
     lips shows. **Real mouth** toggle / `realMouth: false` → cartoon teeth and tongue are drawn instead. That's the
     lip sync: no sounds or mouth-shape guessing.
     *Privacy:* with Real mouth on, a small cartoon-filtered piece of your real camera picture is in the stream.
   - **Eyes:** your eyelid outline, enlarged for a cartoon look. When your lids meet, the eye closes.
   - **Ears:** invented (the face model has no ear dots), placed from the dots it does give: on the sides of the
     head from about brow height to the bottom of the nose. Slim with a soft point, a brownish-red swoosh inside,
     a gold stud and a gold hoop that always hangs straight down. They tilt with you; turning shows more of one ear
     and tucks the other behind the head. **Ears** toggle.
   - **Painted pattern:** an original dark-red, low-opacity pattern (sun rings on the cheeks, a ring and dotted arc on
     the forehead, dots under the eyes and down the nose, chevrons on the chin, waves along the jaw). It's laid out
     around your own features and painted onto the mesh, so it stretches with every expression. **Pattern** toggle.
   - **Expression boost:** on a cartoon, 1:1 movement reads as muted (a real brow raise is a few millimetres). So each
     frame the app fits how your neutral face has simply moved (turn, tilt, lean, using depth so turns are exact) and
     amplifies only what's left: the expression. Brows get the full **Expressiveness** amount (default 2.5×), mouth
     and cheeks about a third of the extra, eyes none (blinks and eye shapes stay exactly yours).
   - **Eyeball tracking:** the pupils follow your iris dots, so the avatar looks where you look. A real glance only
     moves your iris a little, so the movement is measured against your neutral face (looking at the camera =
     centred), amplified (`gazeGain`, 2.2× across and 1.6× up/down) and kept inside the eye outline.
   - **Brows:** your brow outline.
   - **Head:** the thin, semi-transparent border is your face outline pushed outward by a small margin (0.25 inch),
     so it moves with your jaw and cheeks: open your mouth and the chin drops, turn and it narrows. The margin gives
     the avatar a forehead above the area the face model tracks.
7. **Send the drawing, not the camera.** `canvas.captureStream()` turns the canvas into a normal video track for
   WebRTC, `MediaRecorder` or anything else that accepts a `MediaStream`.

If no face is found, the avatar's face relaxes, its eyes close and it falls asleep. It never falls back to the camera.

## Delay

The avatar's caption on the page shows the live delay: **camera → avatar** (from the moment the camera captured
a frame to the avatar being drawn from it), and the camera caption shows how long the face model takes and whether
it's running on your GPU or CPU.

| Where delay comes from | What this app does about it |
|---|---|
| Camera: a new frame every 33 ms at 30 fps | Asks for 60 fps (17 ms) at 640×480; most webcams can do it |
| Waiting for the next screen refresh | Tracks each camera frame the moment it arrives (`requestVideoFrameCallback`) |
| Face model: ~5–15 ms on a GPU, 30+ ms on CPU | Uses the GPU when the browser allows; the caption tells you which |
| Smoothing | One Euro filters that open up as soon as you move: sudden moves catch up within one camera frame. **Smoothness** slider: left = least delay, right = steadiest |
| Video call network (≈100–200 ms) | Can't be removed, but your camera video would have exactly the same delay |

If the caption says **CPU**, turn on hardware acceleration in your browser settings; that's the biggest single win.

**Low frame rate?** The camera caption shows `camera N fps · tracking N fps · model N ms on GPU/CPU`, and if tracking
stays under 24 fps a yellow note says what's holding it back. The usual culprit is **low light**: webcams slow down
to as little as 8 fps in a dim room to take longer exposures, so add light in front of you. Other causes it
detects: the face model on the CPU, WebGL turned off, a slow machine, or battery saving.

## Add it to your app

Copy `src/` into your project. No build step and no npm packages are needed.

```js
import { createAvatarStream } from './src/avatar-stream.js';

const avatar = await createAvatarStream(); // asks for the camera (+ mic)

// Video call: send the avatar (and your mic) instead of the camera.
for (const track of avatar.stream.getTracks()) peerConnection.addTrack(track, avatar.stream);

// Later
avatar.setWireframe(true); // show the dots + mesh
avatar.setShadows(false);  // flat, no lighting
avatar.setSmoothness(0);   // least delay
avatar.setPadding(0.25);   // margin around the face, in inches
avatar.setRealShadows(0.6); // add real shading from the camera (0 = off, the default)
avatar.recenter();         // re-capture your neutral face
avatar.stop();
```

Options: `avatar`, `width`, `height`, `fps` (default 60), `smoothness` (0..1, default 0.35), `expressiveness` (default 2.5), `pattern` (default true), `ears` (default true), `smoke` (default true), `realMouth` (default true), `accessory` (worn above the forehead: `'none'`, `'crown'`, `'halo'`, `'horns'`, `'partyhat'`, `'flowers'`, `'antennae'`, `'sprout'`, `'propeller'`; default `'none'`), `padding` (inches, default 0.25), `mirror`, `badge`, `wireframe`, `shadows`, `realShadows` (0..1, default 0), `audio` (add your mic to `stream`,
passed straight through, never analysed; default `true`), `renderer` (`'auto'` | `'webgl'` | `'2d'`),
`cameraStream` / `micStream` (bring your own), `video` / `canvas` (show them in your UI), `onStatus`,
`onFrame(frame, result, info)`, and `tracker` (advanced: plug in your own dot source).

**Make your own avatar.** Add an entry to `SKINS` in `src/avatars.js`: a `style` (colours, eye size), a `background()`,
a `paint()` for details that should stretch with the face, and a `head()` for the silhouette.

**Live streaming (OBS).** Open the page and add a *Window Capture* of the browser, cropped to the avatar panel.

## Privacy: what leaves your device

| What | Where it goes |
|---|---|
| Camera frames | Nowhere. They're processed in the tab and dropped. |
| The 478 dots | Nowhere, unless your app chooses to send them. |
| Real shadows (if on) | Part of the avatar video: a blurred, colourless trace of your face's shading. |
| The avatar video | Wherever your app sends it (the call). |
| Mic audio | Only as your voice on the call or in a recording. It's never analysed. |
| Face model + library (≈ 4 MB) | Downloaded once from jsDelivr and Google's model storage. |

To avoid even that download, keep local copies:

```bash
sh scripts/vendor.sh     # puts the model + library in ./vendor; the app uses them automatically
```

Because the avatar follows every dot, it keeps your face's **proportions** (the outline of your jaw, where your
features sit), drawn as a cartoon. It hides your face, not your identity: your voice, your name and the way you
move still come through.

**Real shadows reveal more.** They copy your face's actual shading (blurred to 96 px across the face, no colour, eyes
and mouth masked), so someone who knows you could recognise more of you. That's why the library ships with them
**off** (`realShadows: 0`); the demo page turns them on so you can see the effect. Lower the slider, or turn it off,
for more privacy.

## Tuning

- **Avatar looks a bit off from your resting face?** Look straight ahead, relax, close your mouth, press **Recenter**.
- **Too jittery / too laggy:** the **Smoothness** slider (or `smoothness`). The underlying One Euro settings are
  `presets()` in `src/face-rig.js`.
- **Eye size:** `eyeScale: [across, up/down]` in each skin's `style` in `src/avatars.js`.
- **Padding in inches:** measured with your own face. The distance between your eye centres is about 2.5 inches
  on most adults, so 2 inches = 0.8 of that (`EYE_DISTANCE_INCHES` in `src/avatar-stream.js`). It scales with your
  face, so it stays the same on the avatar when you lean in or back.
- **Expressiveness:** the slider (or `expressiveness`, `setExpressiveness()`), 1 = exactly your movement. Per-region
  amounts are in `gains()` in `src/face-rig.js`.
- **Eye movement:** `gazeGain: [across, up/down]` in the style (1 = your real iris movement, higher = more cartoon).
- **Pattern:** colour and strength are `pattern` and `patternOpacity` in the style; the layout is `paintPattern()`
  in `src/avatars.js`.
- **Eyebrow thickness:** `browWeight` in each skin's `style` (1 = the face model's brow thickness, lower = thinner).
- **Shadows:** `shade` (shadow strength), `shine` (highlight strength) and `shadow` (shadow colour) in each skin's
  `style`. The light direction is `LIGHT` and the depth exaggeration `DEPTH_BOOST` in `src/mesh-renderer.js`.
- **Real shadows:** the slider (or `realShadows`). For more or less detail, change `FINE_SIZE` (camera crop
  resolution) in `src/mesh-renderer.js`; contrast is the `2.2` in `CAM_FS`. Where they're allowed is `cameraMask()`
  and `chinZone()` in `src/avatars.js`. Real shadows need WebGL; without it the option is greyed out.
- **Avatar size and position:** the `iedOut` and `cy` lines in `frame()` in `src/face-rig.js`.

## Limits

- One face at a time. Strong backlight or a very dark room makes tracking worse.
- Big head turns (past ~45°) hide half the face from the camera, so the far side gets less accurate.
- Real shadows follow the light in your room. A strong side light (a window) still shows on one side, a little.
- Browsers slow down background tabs. When the tab is hidden the avatar keeps going on a timer, but it may get choppy.
- Tested in desktop Chrome and Edge. Safari and Firefox support everything used here, but Safari's `MediaRecorder` saves MP4, not WebM.

## Files

```
index.html             demo page
styles.css
src/avatar-stream.js   the public API: camera in, avatar MediaStream out
src/tracker.js         loads and runs MediaPipe Face Landmarker (+ its connection lists)
src/topology.js        connection lists → mesh triangles and lip / eye / brow / face outlines (+ the under-jaw rings)
src/face-rig.js        follows every dot: pose vs. face shape, smoothing, neutral face, framing
src/mesh-renderer.js   lights the mesh, stretches the skin over it, adds real shadows (WebGL; canvas-2D fallback)
src/lipsync.js         the mouth, drawn from the lip dots (opening; drawn teeth/tongue as the fallback)
src/real-mouth.js      your real mouth through the opening, with a cartoon (posterize) filter
src/avatars.js         the avatar: skin, head + padding, eyes, brows
src/props3d.js         3D ears and head props (WebGL): posed like your head, cartoon-shaded, ink-outlined
src/accessories.js     the head-prop list, plus 2D fallbacks when WebGL isn't available
src/smoke.js           smoke rising off the border and drifting backward (cheap puff sprites)
src/smoothing.js       One Euro filter
src/call-demo.js       loopback WebRTC call used by "Start test call"
src/config.js          model / library URLs
scripts/vendor.sh      download the model + library for fully offline use
```

## License

MIT. Use it, fork it, ship it in your app.
