# Meshbench

Local web app for **building, rigging, sculpting, and animating 3D game models**. Not shipped with the site — this is a repo tool, sibling to Spritebench.

From the monorepo root:

```bash
npm run models
```

Or from this folder:

```bash
npm run dev
```

- App: http://localhost:5174
- API: http://localhost:8788

GLBs and JSON kits land in `generated/` (gitignored). Export from the editor, then drop the GLB into a game’s `public/` folder.

## Starting a model

- **New** — start from a built-in starter (`Person (rigged)`, `Cat`, `Lamp prop`) or any blank primitive shape.
- **Import / Drop** — drop a `.json` `ModelSpec`, `.glb`, `.gltf`, or `.obj` (+ `.mtl` / textures) onto the viewport, or pick a recent save in `generated/`.
- **Reload** — when viewing a file loaded from `generated/`, click **Reload** in the top bar to pull the latest version from disk (useful when authoring specs externally or via an AI coding assistant).
- **Save** — saves the model (and skeleton) into `generated/` as a GLB, or overwrites an imported source file. `POST /api/save-spec` also lets external scripts write JSON specs into `generated/`.

## Edit in place

- **Orbit / Move / Rotate / Scale** — gizmos on the selected part or group
- **Shapes** — `Sphere`, `Cube`, `Capsule`, `Cylinder`, `Cone`, `Torus`, plus `Lathe` (turned profile), `Extrude` (2D outline + depth + bevel), and `Tube` (3D Catmull-Rom spline + radius + closed loop)
- **Shaping modifiers (Inspector)** — live `Taper` (`Bot` / `Top`), `Arc` (`15°–360°` on `torus`, `cylinder`, `cone`, `sphere`, `lathe`), `Bevel` (`box` and `extrude`), preset profiles/outlines/paths (`lathe`, `extrude`, `tube`), and `Mirror` (`Off` / `X` / `Y` / `Z` live mirrored twin)
- **Boolean CSG** — Shift-click 2 parts in the viewport or outliner, then click `Union`, `Subtract`, or `Intersect` in the Inspector (`three-bvh-csg`); also supported declaratively via `part.csg` in JSON specs
- **Group** — Shift-click parts, then Group (Ctrl/Cmd+G). The group is a JSON pivot (`groups[]`); children stay selectable. Double-click a part to pick its group. Ungroup (Ctrl/Cmd+Shift+G) dissolves it.
- **Cut** — click nodes along the cut (three or more). The amber plane is fitted through those nodes. Cut inserts new vertices on both pieces so the split sits on that plane. Name each new object.
- **Nodes** — click a vertex, then drag axis gizmos. Right-click to insert a vertex. Zoom in on dense scans to see more nodes.
- **Inflate / Smooth** — click-drag sculpt on the surface
- **Ground / Recenter** — sit it on the floor, centre XZ
- Click a kit part to recolour it, or **Add shape** in the inspector to drop a new cube/sphere/etc.
- **Textures** — if the import included a map (OBJ+MTL+image or GLB), toggle the file texture on or off. Off is the untextured look.
- **Timeline** — **Add frame**, mutate the mesh (move parts, sculpt, nodes), **Add frame** again. Play scrubs between poses. **Save frame** writes the live mesh into the selected key. Topology (vertex count per part) must stay the same across frames.
- **Skeleton** — kit people get a humanoid rig (hips, spine, split arms and legs). Rotate a joint with the Rotate tool; children follow. The rig stays inside the mesh and is not drawn on the model. Select a joint to set X/Y/Z rotation caps (degrees from rest); drag a slider to preview that extreme. Rotate and Capture clamp to the caps.
- **Poses** — inspector **Save** stores the current stance (name it, or it becomes Pose 1, 2, …). Click a saved pose to reload it. **Rest** returns to the bind pose. Poses persist in the kit and in the browser, so they come back after a refresh or a new person with the same joints.
- **Capture** — webcam pose (MediaPipe) maps onto that skeleton with two-bone IK. Calibrate from whatever is in frame (shoulders are enough if hips are off camera); occluded limbs stay at rest. Face Landmarker drives blink, gaze, brows, and jaw; Hand Landmarker drives wrists, palms, fingers, and thumbs. Record. Non-humanoid models keep Capture disabled.
- **Pose** — bottom-bar tool after a person is generated. The camera panel sits on the left. Webcam drives the skeleton; **Capture pose** writes that stance as the default rest pose. **3s / 5s / 10s** start a countdown so you can get into position first.
- **Export clip** — GLB with morph + TRS animation. Drop it in a game `public/` folder and play with Three.js:

```js
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

const gltf = await new GLTFLoader().loadAsync('/models/hero-anim.glb')
scene.add(gltf.scene)
const mixer = new THREE.AnimationMixer(gltf.scene)
mixer.clipAction(gltf.animations[0]).play()
// in your loop: mixer.update(dt)
```

- **Export GLB** — downloads and saves under `generated/` (includes the clip if you added two or more frames)

## Headless CLI (validate, contact sheet, GLB)

Validate a `ModelSpec` JSON file, optionally ground & center it (`Box3`), render a 4-angle contact-sheet PNG (`FRONT`, `3/4 RIGHT`, `BACK`, `TOP 3/4`), and export a binary `.glb`:

```bash
npm run cli -w @easeupmush/dynamic-model-gen -- generated/my-model.json --ground --save-generated
```

See [SPEC_GUIDE.md](./SPEC_GUIDE.md) for the complete `ModelSpec` schema, shaping modifiers (`taper`, `arc`, `bevel`, `mirror`, `csg`), and composable `recipes` (`wheel`, `arch`, `handle`, `eyes`, `ring`).

## Composable Assemblies in UI

- **Add assembly** (Inspector) — one-click **Wheel** (grouped tire + rim + hub), **Arch**, **Handle**, **Eyes** (auto-fitted to the selected part or `head`), and **Ring ×6** (radial array of 6 parts around Y).

## Stack

- Vite + React UI
- Three.js viewport (orbit, transform, sculpt, rig, mocap)
- Express API (`generated/` storage & static serving)
