# Meshbench `ModelSpec` Authoring Guide (LLM-Agnostic)

Use this guide when generating or editing 3D models for any game in Ease Up Mush using Meshbench.
You do **not** need a local Ollama or Shap-E backend — author a `ModelSpec` JSON file, validate & inspect its 4-angle contact sheet via the CLI, and load/reload it in the Meshbench web UI.

---

## 1. Workflow Loop

1. Write a `ModelSpec` JSON file (or generate it from a script), e.g. `tools/dynamic-model-gen/generated/tankard.json`.
2. Run the headless CLI to validate bounds/parents, ground it on `y = 0`, render a 4-angle contact-sheet PNG, and export a `.glb`:
   ```bash
   npm run cli -w @easeupmush/dynamic-model-gen -- tools/dynamic-model-gen/generated/tankard.json --ground --save-generated
   ```
3. Open the generated `*-sheet.png` (`FRONT`, `3/4 RIGHT`, `BACK`, `TOP 3/4`) to visually check silhouette, seams, proportions, and grounding.
4. Iterate on the JSON and re-run the CLI, or click **Import** → open the `.json`/`.glb` in Meshbench (`http://localhost:5174`) and click **Reload** in the top bar after edits on disk.
5. Copy the final `.glb` into `apps/<slug>/public/models/`.

---

## 2. `ModelSpec` Schema

```jsonc
{
  "name": "Copper Tankard",
  "kind": "prop",           // "prop" | "character" | "creature" | "vehicle"
  "style": "clay",          // "clay" | "toy" | "low-poly" | "plush" | "voxel"
  "density": "medium",      // "chunky" | "medium" | "fine"
  "groups": [
    {
      "id": "body-group",
      "label": "Tankard",
      "parent": null,
      "position": [0, 0, 0],
      "rotation": [0, 0, 0],
      "scale": [1, 1, 1]
    }
  ],
  "parts": [
    {
      "id": "cup",
      "label": "Cup",
      "shape": "lathe",
      "parent": "body-group",
      "position": [0, 0.5, 0],
      "rotation": [0, 0, 0],
      "scale": [0.7, 0.9, 0.7],
      "color": "#c47a4a",
      "roughness": 0.45,
      "metalness": 0.4,
      "profile": [[0, -0.5], [0.38, -0.5], [0.42, 0], [0.34, 0.5], [0, 0.5]],
      "taper": [1.0, 0.95],
      "csg": [
        { "op": "subtract", "shape": "cylinder", "position": [0, 0.12, 0], "scale": [0.68, 0.85, 0.68] }
      ]
    }
  ],
  "recipes": [
    { "kind": "handle", "id": "handle", "parent": "body-group", "position": [0.34, 0.48, 0], "color": "#b86e42" }
  ]
}
```

### Supported Shapes (`shape`)

| `shape` | Unit bounds | Shape-specific fields |
| --- | --- | --- |
| `sphere` | `r = 0.5` | `arc` (sweep radians `0..2π`) |
| `box` | `1 × 1 × 1` | `bevel` (`0..0.24`, preserves exact `1 × 1 × 1` bounds) |
| `capsule` | `1 × 1 × 1` | — |
| `cylinder` | `r = 0.5, h = 1` | `arc` (sweep radians `0..2π`) |
| `cone` | `r = 0.5, h = 1` | `arc` (sweep radians `0..2π`) |
| `torus` | `R = 0.35, r = 0.16` | `arc` (sweep radians `0..2π`) |
| `lathe` | `LatheGeometry` around Y | `profile?: [radius, y][]`, `arc?: number` |
| `extrude` | 2D `Shape` extruded along Z | `outline?: [x, y][]`, `depth?: number`, `bevel?: number` |
| `tube` | `CatmullRomCurve3` sweep | `path?: [x, y, z][]`, `radius?: number`, `closed?: boolean` |

### Shaping Modifiers on Any `ModelPart`

- **`taper?: [bottom, top]`** — linearly scales XZ from bottom (`y-`) to top (`y+`). Great for tapered limbs, flared skirts, chimneys, snouts, and blades.
- **`arc?: number`** — sweep angle in radians (`0.15..6.283`) for `torus`, `cylinder`, `cone`, `sphere`, `lathe`.
- **`bevel?: number`** — bevel thickness for `box` (`0..0.24`) and `extrude` (`0..0.15`).
- **`mirror?: "x" | "y" | "z"`** — automatically builds a positive-scale mirrored twin across that axis (ideal for symmetric arms, ears, horns, wings, fenders).
- **`csg?: CsgModifier[]`** — boolean `union`, `subtract`, or `intersect` cutters in unit local space (`{ op, shape, position?, rotation?, scale?, taper?, arc?, bevel?, ... }`). Great for hollow cups, windows, archways, notches, and cutouts.
- **`anchor?: "center" | "y-" | "y+"`** — shifts pivot to bottom/top for joint-hinged limbs.
- **`role?: HumanoidRole`** — binds part to the humanoid skeleton for IK, poses, ragdoll, and webcam mocap.

---

## 3. Composable `recipes`

Instead of repeating symmetric or radial parts by hand, include a `recipes` array on the `ModelSpec` (or use `expandSpecRecipes` in code):

- `{"kind": "eyes", "parent": "head", "spread": 0.14, "y": 0.08, "z": 0.22, "size": 0.05, "color": "#1a1814"}`
- `{"kind": "pair", "id": "horn", "parent": "head", "shape": "cone", "position": [0.16, 0.2, 0], "rotation": [0.2, 0, 0.35], "scale": [0.08, 0.24, 0.08], "color": "#e6d8be"}`
- `{"kind": "wheel", "id": "wheel-fl", "position": [-0.55, 0.22, 0.6], "radius": 0.44}` (creates grouped tire + rim + hub)
- `{"kind": "arch", "id": "doorway", "position": [0, 0.5, 0], "color": "#c8b39a"}`
- `{"kind": "handle", "id": "mug-handle", "parent": "cup", "position": [0.35, 0.5, 0], "color": "#c47a4a"}`
- `{"kind": "ring", "id": "spoke", "count": 6, "radius": 0.4, "position": [0, 0.3, 0], "shape": "box", "scale": [0.1, 0.1, 0.24]}`

---

## 4. Validation & Coordinate Conventions

- Units are **meters**, `+Y` is **up**, `+Z` is **front** (facing the camera).
- Always ground props on `y = 0` and center on `x = 0, z = 0` (`groundAndCenterSpec(spec)` or `--ground` in CLI).
- Avoid parent cycles or dangling `parent` IDs — `validateSpec()` checks all IDs, dimensions, and tree integrity.
