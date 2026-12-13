export type PartShape =
  | 'sphere'
  | 'box'
  | 'capsule'
  | 'cylinder'
  | 'cone'
  | 'torus'
  | 'lathe'
  | 'extrude'
  | 'tube'

export type MirrorAxis = 'x' | 'y' | 'z'

export type CsgOpKind = 'union' | 'subtract' | 'intersect'

export type CsgModifier = {
  op: CsgOpKind
  shape: PartShape
  position?: [number, number, number]
  rotation?: [number, number, number]
  scale?: [number, number, number]
  taper?: [number, number]
  arc?: number
  bevel?: number
  profile?: [number, number][]
  outline?: [number, number][]
  depth?: number
  path?: [number, number, number][]
  radius?: number
  closed?: boolean
}

export type PartGeometryFields = {
  /** Linear XZ multiplier from bottom (y-) to top (y+), e.g. [1.2, 0.7]. */
  taper?: [number, number]
  /** Sweep angle in radians (0..2π) for torus, cylinder, cone, sphere, lathe. */
  arc?: number
  /** Bevel size for box (0..0.24) and extrude (0..0.15). */
  bevel?: number
  /** Emit an automatic mirrored twin across this local/group axis. */
  mirror?: MirrorAxis
  /** [radius, y] revolution profile for shape === 'lathe'. */
  profile?: [number, number][]
  /** [x, y] 2D polygon outline for shape === 'extrude'. */
  outline?: [number, number][]
  /** Extrusion depth for shape === 'extrude'. */
  depth?: number
  /** 3D Catmull-Rom spline points for shape === 'tube'. */
  path?: [number, number, number][]
  /** Tube cross-section radius for shape === 'tube'. */
  radius?: number
  /** Closed spline loop for shape === 'tube'. */
  closed?: boolean
  /** Declarative CSG boolean cuts/unions applied in unit local space. */
  csg?: CsgModifier[]
}

/** Where the part pivot sits relative to the mesh. Limb bones use `y-` so they rotate at the joint. */
export type PartAnchor = 'center' | 'y-' | 'y+'

export const HUMANOID_ROLES = [
  'hips',
  'spine',
  'neck',
  'head',
  'upperArm-l',
  'upperArm-r',
  'lowerArm-l',
  'lowerArm-r',
  'wrist-l',
  'wrist-r',
  'hand-l',
  'hand-r',
  'upperLeg-l',
  'upperLeg-r',
  'lowerLeg-l',
  'lowerLeg-r',
  'foot-l',
  'foot-r',
] as const

export type HumanoidRole = (typeof HUMANOID_ROLES)[number]

export const HUMANOID_ROLE_LABELS: Record<HumanoidRole, string> = {
  hips: 'Hips',
  spine: 'Spine',
  neck: 'Neck',
  head: 'Head',
  'upperArm-l': 'Upper arm L',
  'upperArm-r': 'Upper arm R',
  'lowerArm-l': 'Lower arm L',
  'lowerArm-r': 'Lower arm R',
  'wrist-l': 'Wrist L',
  'wrist-r': 'Wrist R',
  'hand-l': 'Hand L',
  'hand-r': 'Hand R',
  'upperLeg-l': 'Upper leg L',
  'upperLeg-r': 'Upper leg R',
  'lowerLeg-l': 'Lower leg L',
  'lowerLeg-r': 'Lower leg R',
  'foot-l': 'Foot L',
  'foot-r': 'Foot R',
}

/** Degrees from rest. Min/max are inclusive. */
export type AxisLimit = {
  min: number
  max: number
}

export type JointLimits = {
  x: AxisLimit
  y: AxisLimit
  z: AxisLimit
}

export type SkeletonJoint = {
  id: string
  role: HumanoidRole
  parent?: string
  restPosition: [number, number, number]
  restRotation: [number, number, number]
  limits?: JointLimits
}

export type ModelSkeleton = {
  joints: SkeletonJoint[]
  /** Editable bones, in part-handle local space. */
  bones?: SkeletonBone[]
  /** Parent/child links between bones. */
  links?: SkeletonLink[]
}

/** A bone living inside one part. Head/tail are local to the part pivot. */
export type SkeletonBone = {
  id: string
  partId: string
  role?: HumanoidRole
  head: [number, number, number]
  tail: [number, number, number]
}

/** Joint from parent bone to child bone. */
export type SkeletonLink = {
  id: string
  parent: string
  child: string
}

/** Named snapshot of local joint/part TRS. Reload later from the inspector. */
export type SavedPose = {
  id: string
  name: string
  joints: {
    id: string
    quaternion: [number, number, number, number]
    position?: [number, number, number]
    scale?: [number, number, number]
  }[]
}

export type ModelPart = PartGeometryFields & {
  id: string
  label: string
  shape: PartShape
  /** Parent group or part id. Position/rotation are local to that node. */
  parent?: string
  position: [number, number, number]
  rotation: [number, number, number]
  scale: [number, number, number]
  color: string
  roughness: number
  metalness: number
  role?: HumanoidRole
  anchor?: PartAnchor
}

/** Empty pivot. Children move/rotate/scale with it; each child stays selectable. */
export type ModelGroup = {
  id: string
  label: string
  parent?: string
  position: [number, number, number]
  rotation: [number, number, number]
  scale: [number, number, number]
}

export type SceneNodeInfo = {
  id: string
  label: string
  kind: 'part' | 'group'
  parent?: string
}

export type ModelSpec = {
  name: string
  kind: string
  style: string
  density: 'chunky' | 'medium' | 'fine'
  parts: ModelPart[]
  groups?: ModelGroup[]
  skeleton?: ModelSkeleton
  poses?: SavedPose[]
}

export const PART_SHAPES: PartShape[] = [
  'sphere',
  'box',
  'capsule',
  'cylinder',
  'cone',
  'torus',
  'lathe',
  'extrude',
  'tube',
]

export const PART_SHAPE_LABELS: Record<PartShape, string> = {
  sphere: 'Sphere',
  box: 'Cube',
  capsule: 'Capsule',
  cylinder: 'Cylinder',
  cone: 'Cone',
  torus: 'Torus',
  lathe: 'Lathe',
  extrude: 'Extrude',
  tube: 'Tube',
}

export const ARC_SHAPES: ReadonlySet<PartShape> = new Set([
  'torus',
  'cylinder',
  'cone',
  'sphere',
  'lathe',
])

export const LATHE_PRESETS: { id: string; label: string; profile: [number, number][] }[] = [
  {
    id: 'goblet',
    label: 'Goblet',
    profile: [
      [0, -0.5],
      [0.28, -0.5],
      [0.3, -0.43],
      [0.11, -0.36],
      [0.08, -0.06],
      [0.36, 0.16],
      [0.42, 0.44],
      [0.36, 0.5],
      [0, 0.5],
    ],
  },
  {
    id: 'vase',
    label: 'Vase',
    profile: [
      [0, -0.5],
      [0.24, -0.5],
      [0.42, -0.18],
      [0.38, 0.14],
      [0.18, 0.34],
      [0.26, 0.5],
      [0, 0.5],
    ],
  },
  {
    id: 'pillar',
    label: 'Pillar',
    profile: [
      [0, -0.5],
      [0.44, -0.5],
      [0.44, -0.4],
      [0.28, -0.34],
      [0.24, 0.34],
      [0.42, 0.41],
      [0.44, 0.5],
      [0, 0.5],
    ],
  },
  {
    id: 'bell',
    label: 'Bell',
    profile: [
      [0, -0.5],
      [0.48, -0.5],
      [0.36, -0.35],
      [0.28, 0.12],
      [0.2, 0.38],
      [0.08, 0.48],
      [0, 0.5],
    ],
  },
  {
    id: 'dome',
    label: 'Dome',
    profile: [
      [0, -0.5],
      [0.48, -0.5],
      [0.46, -0.2],
      [0.38, 0.12],
      [0.22, 0.36],
      [0, 0.5],
    ],
  },
]

export const EXTRUDE_PRESETS: { id: string; label: string; outline: [number, number][] }[] = [
  {
    id: 'shield',
    label: 'Shield',
    outline: [
      [-0.36, 0.46],
      [0.36, 0.46],
      [0.44, 0.08],
      [0.24, -0.3],
      [0, -0.48],
      [-0.24, -0.3],
      [-0.44, 0.08],
    ],
  },
  {
    id: 'hex',
    label: 'Hex',
    outline: [
      [0, 0.48],
      [0.42, 0.24],
      [0.42, -0.24],
      [0, -0.48],
      [-0.42, -0.24],
      [-0.42, 0.24],
    ],
  },
  {
    id: 'star',
    label: 'Star',
    outline: [
      [0, 0.5],
      [0.14, 0.16],
      [0.48, 0.14],
      [0.21, -0.08],
      [0.31, -0.44],
      [0, -0.22],
      [-0.31, -0.44],
      [-0.21, -0.08],
      [-0.48, 0.14],
      [-0.14, 0.16],
    ],
  },
  {
    id: 'blade',
    label: 'Blade',
    outline: [
      [0, 0.5],
      [0.16, 0.25],
      [0.14, -0.46],
      [-0.14, -0.46],
      [-0.16, 0.25],
    ],
  },
  {
    id: 'arch',
    label: 'Arch',
    outline: [
      [-0.44, -0.48],
      [-0.44, 0.12],
      [-0.26, 0.42],
      [0, 0.5],
      [0.26, 0.42],
      [0.44, 0.12],
      [0.44, -0.48],
      [0.2, -0.48],
      [0.2, 0.08],
      [0, 0.24],
      [-0.2, 0.08],
      [-0.2, -0.48],
    ],
  },
]

export const TUBE_PRESETS: { id: string; label: string; path: [number, number, number][]; closed?: boolean }[] = [
  {
    id: 'scurve',
    label: 'S-curve',
    path: [
      [0, -0.45, 0],
      [0.24, -0.2, 0.12],
      [-0.2, 0.18, -0.1],
      [0.08, 0.45, 0],
    ],
  },
  {
    id: 'handle',
    label: 'Handle',
    path: [
      [0, -0.4, 0],
      [0.34, -0.32, 0],
      [0.38, 0.32, 0],
      [0, 0.4, 0],
    ],
  },
  {
    id: 'arch',
    label: 'Arch',
    path: [
      [-0.42, -0.35, 0],
      [-0.3, 0.28, 0],
      [0, 0.45, 0],
      [0.3, 0.28, 0],
      [0.42, -0.35, 0],
    ],
  },
  {
    id: 'ring',
    label: 'Loop',
    closed: true,
    path: [
      [0.35, 0, 0],
      [0, 0.35, 0.14],
      [-0.35, 0, 0],
      [0, -0.35, -0.14],
    ],
  },
  {
    id: 'coil',
    label: 'Coil',
    path: [
      [0.25, -0.45, 0],
      [0, -0.25, 0.25],
      [-0.25, 0, 0],
      [0, 0.25, -0.25],
      [0.25, 0.45, 0],
    ],
  },
]
