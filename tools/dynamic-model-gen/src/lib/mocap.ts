import * as THREE from 'three'
import type { JointPose } from './anim'
import {
  quatAim,
  restAxis,
  twoBoneIk,
  type RigBind,
} from './skeleton'
import type { HumanoidRole, ModelPart, SkeletonJoint } from './spec'

export const POSE_INDEX = {
  nose: 0,
  leftEye: 2,
  rightEye: 5,
  leftEar: 7,
  rightEar: 8,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
} as const

export const POSE_LINKS: [number, number][] = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [25, 27],
  [24, 26],
  [26, 28],
  [7, 0],
  [8, 0],
]

/** Compact FaceMesh rings for the webcam overlay (not the full 478 tesselation). */
const FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
const FACE_LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 61]
const FACE_LEFT_EYE = [33, 160, 158, 133, 153, 144, 33]
const FACE_RIGHT_EYE = [263, 387, 385, 362, 380, 373, 263]
const FACE_LEFT_BROW = [70, 63, 105, 66, 107]
const FACE_RIGHT_BROW = [300, 293, 334, 296, 336]
const FACE_NOSE = [168, 6, 197, 195, 5, 4, 1, 19, 94]

export const FACE_PART_IDS = [
  'pupil-l',
  'pupil-r',
  'lid-l',
  'lid-r',
  'brow-l',
  'brow-r',
  'jaw',
  'mouth',
  'lip-upper',
  'mouth-cavity',
  'throat',
  'teeth-upper',
  'teeth-lower',
  'tongue',
] as const

export const HAND_INDEX = {
  wrist: 0,
  thumbCmc: 1,
  thumbMcp: 2,
  thumbIp: 3,
  thumbTip: 4,
  indexMcp: 5,
  indexPip: 6,
  indexDip: 7,
  indexTip: 8,
  middleMcp: 9,
  middlePip: 10,
  middleDip: 11,
  middleTip: 12,
  ringMcp: 13,
  ringPip: 14,
  ringDip: 15,
  ringTip: 16,
  pinkyMcp: 17,
  pinkyPip: 18,
  pinkyDip: 19,
  pinkyTip: 20,
} as const

const HAND_LINKS: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [0, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [0, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [5, 9],
  [9, 13],
  [13, 17],
]

const FINGER_CHAINS: { id: number; mcp: number; pip: number; dip: number; tip: number }[] = [
  { id: 1, mcp: 5, pip: 6, dip: 7, tip: 8 },
  { id: 2, mcp: 9, pip: 10, dip: 11, tip: 12 },
  { id: 3, mcp: 13, pip: 14, dip: 15, tip: 16 },
  { id: 4, mcp: 17, pip: 18, dip: 19, tip: 20 },
]

export type PoseQuality = 'lite' | 'full' | 'heavy'

export const POSE_QUALITY_OPTIONS: { id: PoseQuality; label: string }[] = [
  { id: 'lite', label: 'Lite (local)' },
  { id: 'full', label: 'Full (accurate)' },
  { id: 'heavy', label: 'Heavy (best)' },
]

export type MocapSmoothing = 'off' | 'light' | 'smooth'

export const MOCAP_SMOOTHING_OPTIONS: { id: MocapSmoothing; label: string }[] = [
  { id: 'off', label: 'Raw' },
  { id: 'light', label: 'Balanced' },
  { id: 'smooth', label: 'Smooth' },
]

export type MocapPoint = { x: number; y: number; z: number; vis: number }

export type MocapCalib = {
  rest: MocapPoint[]
  scale: number
  mirror: boolean
  root: 'hips' | 'shoulders'
  restHipY: number
  hipQuat: [number, number, number, number]
  headQuat: [number, number, number, number]
  faceHeadQuat?: [number, number, number, number]
}

export type TrackedHand = {
  side: 'l' | 'r'
  image: MocapPoint[]
  world: MocapPoint[]
}

export type LandmarkFrame = {
  image: MocapPoint[]
  world: MocapPoint[]
  face?: MocapPoint[]
  faceQuat?: [number, number, number, number]
  blendshapes?: Record<string, number>
  hands?: TrackedHand[]
}

export type FaceDrive = {
  blinkL: number
  blinkR: number
  lookLX: number
  lookLY: number
  lookRX: number
  lookRY: number
  jaw: number
  smile: number
  browL: number
  browR: number
}

type PoseLandmarkerHandle = {
  detectForVideo: (
    video: HTMLVideoElement,
    timestamp: number,
  ) => { worldLandmarks?: { x: number; y: number; z: number; visibility?: number }[][]; landmarks?: { x: number; y: number; z: number; visibility?: number }[][] }
  close: () => void
}

type FaceMatrix = {
  rows: number
  columns: number
  data: number[]
}

type FaceLandmarkerHandle = {
  detectForVideo: (
    video: HTMLVideoElement,
    timestamp: number,
  ) => {
    faceLandmarks?: { x: number; y: number; z: number; visibility?: number }[][]
    faceBlendshapes?: { categories?: { categoryName?: string; score?: number }[] }[]
    facialTransformationMatrixes?: FaceMatrix[]
  }
  close: () => void
}

type HandLandmarkerHandle = {
  detectForVideo: (
    video: HTMLVideoElement,
    timestamp: number,
  ) => {
    landmarks?: { x: number; y: number; z: number; visibility?: number }[][]
    worldLandmarks?: { x: number; y: number; z: number; visibility?: number }[][]
    handedness?: { categoryName?: string; score?: number }[][]
    handednesses?: { categoryName?: string; score?: number }[][]
  }
  close: () => void
}

const _mid = new THREE.Vector3()
const _right = new THREE.Vector3()
const _up = new THREE.Vector3()
const _forward = new THREE.Vector3()
const _mat = new THREE.Matrix4()
const _hipQ = new THREE.Quaternion()
const _headQ = new THREE.Quaternion()
const _invHip = new THREE.Quaternion()
const _parentQ = new THREE.Quaternion()
const _pos = new THREE.Vector3()
const _target = new THREE.Vector3()
const _pole = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _faceQ = new THREE.Quaternion()
const _faceE = new THREE.Euler()
const _palmQ = new THREE.Quaternion()
const _neckDeltaQ = new THREE.Quaternion()
const _neckRestQ = new THREE.Quaternion()
const _neckAimQ = new THREE.Quaternion()
const _headMatrix = new THREE.Matrix4()
const _headCol0 = new THREE.Vector3()
const _headCol1 = new THREE.Vector3()
const _headCol2 = new THREE.Vector3()
const REST_FACE: FaceDrive = {
  blinkL: 0,
  blinkR: 0,
  lookLX: 0,
  lookLY: 0,
  lookRX: 0,
  lookRY: 0,
  jaw: 0,
  smile: 0,
  browL: 0,
  browR: 0,
}

function asPoint(raw: { x: number; y: number; z: number; visibility?: number } | undefined): MocapPoint {
  if (!raw) return { x: 0, y: 0, z: 0, vis: 0 }
  return { x: raw.x, y: raw.y, z: raw.z, vis: raw.visibility ?? 1 }
}

export function pointsFromLandmarks(
  list: { x: number; y: number; z: number; visibility?: number }[] | undefined,
): MocapPoint[] {
  if (!list?.length) return []
  return list.map((item) => asPoint(item))
}

export function toThreePoint(point: MocapPoint, mirror: boolean): THREE.Vector3 {
  // MediaPipe world landmarks: +Y down, smaller Z closer to camera. Three.js: +Y up, +Z toward the typical view.
  return new THREE.Vector3(mirror ? -point.x : point.x, -point.y, -point.z)
}

const VIS_MIN = 0.35

function vis(points: MocapPoint[], index: number): number {
  return points[index]?.vis ?? 0
}

function seen(points: MocapPoint[], index: number): boolean {
  return vis(points, index) >= VIS_MIN
}

function seenChain(points: MocapPoint[], ...indexes: number[]): boolean {
  return indexes.every((index) => seen(points, index))
}

function threeAt(points: MocapPoint[], index: number, mirror: boolean): THREE.Vector3 {
  const point = points[index] ?? { x: 0, y: 0, z: 0, vis: 0 }
  return toThreePoint(point, mirror)
}

function midpoint(a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3 {
  return a.clone().add(b).multiplyScalar(0.5)
}

type BodyFrame = {
  origin: THREE.Vector3
  quat: THREE.Quaternion
  kind: 'hips' | 'shoulders'
}

function frameFromPair(
  origin: THREE.Vector3,
  right: THREE.Vector3,
  upHint: THREE.Vector3,
  kind: 'hips' | 'shoulders',
): BodyFrame | null {
  _right.copy(right)
  _up.copy(upHint)
  if (_right.lengthSq() < 1e-8 || _up.lengthSq() < 1e-8) return null
  _right.normalize()
  _up.normalize()
  _forward.copy(_right).cross(_up)
  if (_forward.lengthSq() < 1e-8) return null
  _forward.normalize()
  _up.copy(_forward).cross(_right).normalize()
  _mat.makeBasis(_right, _up, _forward)
  _hipQ.setFromRotationMatrix(_mat)
  return { origin: origin.clone(), quat: _hipQ.clone(), kind }
}

function hipFrame(points: MocapPoint[], mirror: boolean): BodyFrame | null {
  if (!seenChain(points, POSE_INDEX.leftHip, POSE_INDEX.rightHip)) return null
  const leftHip = threeAt(points, POSE_INDEX.leftHip, mirror)
  const rightHip = threeAt(points, POSE_INDEX.rightHip, mirror)
  _mid.copy(midpoint(leftHip, rightHip))
  if (seenChain(points, POSE_INDEX.leftShoulder, POSE_INDEX.rightShoulder)) {
    _up.copy(
      midpoint(
        threeAt(points, POSE_INDEX.leftShoulder, mirror),
        threeAt(points, POSE_INDEX.rightShoulder, mirror),
      ),
    ).sub(_mid)
  } else {
    _up.set(0, 1, 0)
  }
  return frameFromPair(_mid, rightHip.clone().sub(leftHip), _up, 'hips')
}

function shoulderFrame(points: MocapPoint[], mirror: boolean): BodyFrame | null {
  if (!seenChain(points, POSE_INDEX.leftShoulder, POSE_INDEX.rightShoulder)) return null
  const leftSh = threeAt(points, POSE_INDEX.leftShoulder, mirror)
  const rightSh = threeAt(points, POSE_INDEX.rightShoulder, mirror)
  _mid.copy(midpoint(leftSh, rightSh))
  if (seen(points, POSE_INDEX.nose)) {
    _up.copy(threeAt(points, POSE_INDEX.nose, mirror)).sub(_mid)
  } else {
    _up.set(0, 1, 0)
  }
  return frameFromPair(_mid, rightSh.clone().sub(leftSh), _up, 'shoulders')
}

function bodyFrame(points: MocapPoint[], mirror: boolean): BodyFrame | null {
  return hipFrame(points, mirror) ?? shoulderFrame(points, mirror)
}

function landmarkPair(
  points: MocapPoint[],
  left: number,
  right: number,
  mirror: boolean,
): { left: THREE.Vector3; right: THREE.Vector3 } | null {
  if (!seen(points, left) || !seen(points, right)) return null
  return { left: threeAt(points, left, mirror), right: threeAt(points, right, mirror) }
}

function headFrame(points: MocapPoint[], mirror: boolean): THREE.Quaternion | null {
  if (!seen(points, POSE_INDEX.nose)) return null
  const pair =
    landmarkPair(points, POSE_INDEX.leftEye, POSE_INDEX.rightEye, mirror) ??
    landmarkPair(points, POSE_INDEX.leftEar, POSE_INDEX.rightEar, mirror)
  if (!pair) return null
  const nose = threeAt(points, POSE_INDEX.nose, mirror)
  _mid.copy(midpoint(pair.left, pair.right))
  _right.copy(pair.right).sub(pair.left)
  _forward.copy(nose).sub(_mid)
  if (_right.lengthSq() < 1e-8 || _forward.lengthSq() < 1e-8) return null
  _right.normalize()
  _forward.normalize()
  _up.copy(_right).cross(_forward)
  if (_up.lengthSq() < 1e-8) return null
  if (_up.y < 0) {
    _up.negate()
    _right.negate()
  }
  _up.normalize()
  _forward.copy(_right).cross(_up).normalize()
  _mat.makeBasis(_right, _up, _forward)
  return _headQ.setFromRotationMatrix(_mat).clone()
}

function personSpan(
  points: MocapPoint[],
  mirror: boolean,
  frame: BodyFrame,
): { length: number; mode: 'height' | 'width' } {
  if (seen(points, POSE_INDEX.nose)) {
    const length = Math.abs(threeAt(points, POSE_INDEX.nose, mirror).y - frame.origin.y)
    if (length > 1e-4) return { length, mode: 'height' }
  }
  if (seenChain(points, POSE_INDEX.leftShoulder, POSE_INDEX.rightShoulder)) {
    const length = threeAt(points, POSE_INDEX.leftShoulder, mirror).distanceTo(
      threeAt(points, POSE_INDEX.rightShoulder, mirror),
    )
    if (length > 1e-4) return { length, mode: 'width' }
  }
  return { length: 0, mode: 'height' }
}

export function measureHeight(points: MocapPoint[], mirror: boolean): number {
  const frame = bodyFrame(points, mirror)
  if (!frame) return 0
  return personSpan(points, mirror, frame).length
}

export function headQuatFromFaceMatrix(
  matrix: FaceMatrix | undefined,
  mirror: boolean,
): [number, number, number, number] | undefined {
  if (!matrix || matrix.rows !== 4 || matrix.columns !== 4 || matrix.data.length < 16) return undefined
  const d = matrix.data
  const rowMajor =
    Math.abs(d[3]) + Math.abs(d[7]) + Math.abs(d[11]) >
    Math.abs(d[12]) + Math.abs(d[13]) + Math.abs(d[14])
  _headMatrix.fromArray(d)
  if (rowMajor) _headMatrix.transpose()
  _headMatrix.extractBasis(_headCol0, _headCol1, _headCol2)
  if (
    _headCol0.lengthSq() < 1e-8 ||
    _headCol1.lengthSq() < 1e-8 ||
    _headCol2.lengthSq() < 1e-8
  ) {
    return undefined
  }
  _headCol0.normalize()
  _headCol1.normalize()
  _headCol2.normalize()
  _headMatrix.makeBasis(_headCol0, _headCol1, _headCol2)
  _headQ.setFromRotationMatrix(_headMatrix)
  if (!Number.isFinite(_headQ.x) || !Number.isFinite(_headQ.w)) return undefined
  if (mirror) {
    // Reflect rotation across YZ plane (x -> -x): pitch stays, yaw & roll flip.
    _headQ.set(_headQ.x, -_headQ.y, -_headQ.z, _headQ.w).normalize()
  }
  return [_headQ.x, _headQ.y, _headQ.z, _headQ.w]
}

export function makeCalib(
  rest: MocapPoint[],
  modelHeight: number,
  mirror = true,
  modelShoulderWidth = modelHeight * 0.28,
  restFaceQuat?: [number, number, number, number],
): MocapCalib | null {
  if (!rest.length) return null
  const frame = bodyFrame(rest, mirror)
  if (!frame) return null
  const span = personSpan(rest, mirror, frame)
  if (span.length < 1e-4) return null
  const modelSpan =
    span.mode === 'width'
      ? Math.max(0.12, modelShoulderWidth)
      : frame.kind === 'hips'
        ? modelHeight
        : Math.max(0.16, modelHeight * 0.42)
  const head = headFrame(rest, mirror)
  return {
    rest,
    mirror,
    root: frame.kind,
    scale: modelSpan / span.length,
    restHipY: frame.origin.y,
    hipQuat: [frame.quat.x, frame.quat.y, frame.quat.z, frame.quat.w],
    headQuat: head ? [head.x, head.y, head.z, head.w] : [0, 0, 0, 1],
    ...(restFaceQuat ? { faceHeadQuat: [...restFaceQuat] as [number, number, number, number] } : {}),
  }
}

export interface CalibCollectResult {
  ready: boolean
  count: number
  total: number
  avgWorld?: MocapPoint[]
  avgFaceQuat?: [number, number, number, number]
}

/**
 * Accumulates multiple valid MediaPipe frames and averages each landmark by
 * visibility weight plus hemisphere-aligned face head quaternions.
 * Reduces single-frame jitter / blink / partial occlusion during calibration.
 */
export class CalibCollector {
  readonly targetFrames: number
  private worlds: MocapPoint[][] = []
  private faceQuats: [number, number, number, number][] = []

  constructor(targetFrames = 12) {
    this.targetFrames = Math.max(1, Math.round(targetFrames))
  }

  get count(): number {
    return this.worlds.length
  }

  reset(): void {
    this.worlds.length = 0
    this.faceQuats.length = 0
  }

  push(frame: LandmarkFrame, mirror = true): CalibCollectResult {
    if (!frame.world.length) {
      return { ready: false, count: this.worlds.length, total: this.targetFrames }
    }
    const bf = bodyFrame(frame.world, mirror)
    if (!bf) {
      return { ready: false, count: this.worlds.length, total: this.targetFrames }
    }
    const span = personSpan(frame.world, mirror, bf)
    if (span.length < 1e-4) {
      return { ready: false, count: this.worlds.length, total: this.targetFrames }
    }

    this.worlds.push(frame.world.map((p) => ({ ...p })))
    if (frame.faceQuat) {
      this.faceQuats.push([...frame.faceQuat] as [number, number, number, number])
    }

    const count = this.worlds.length
    if (count < this.targetFrames) {
      return { ready: false, count, total: this.targetFrames }
    }

    const landmarkCount = Math.max(...this.worlds.map((w) => w.length))
    const avgWorld: MocapPoint[] = []
    for (let i = 0; i < landmarkCount; i++) {
      let sx = 0
      let sy = 0
      let sz = 0
      let sw = 0
      let visSum = 0
      let visCount = 0
      let fallback: MocapPoint | null = null
      for (const w of this.worlds) {
        const p = w[i]
        if (!p) continue
        fallback = p
        const v = p.vis
        // Weight visible samples strongly while keeping a small floor if all frames have low vis.
        const weight = Math.max(0.02, v)
        sx += p.x * weight
        sy += p.y * weight
        sz += p.z * weight
        sw += weight
        visSum += v
        visCount++
      }
      if (!fallback || sw <= 0) {
        avgWorld.push({ x: 0, y: 0, z: 0, vis: 0 })
      } else {
        avgWorld.push({
          x: sx / sw,
          y: sy / sw,
          z: sz / sw,
          vis: visCount > 0 ? visSum / visCount : fallback.vis,
        })
      }
    }

    let avgFaceQuat: [number, number, number, number] | undefined
    if (this.faceQuats.length > 0) {
      const ref = this.faceQuats[0]
      let qx = 0
      let qy = 0
      let qz = 0
      let qw = 0
      for (const q of this.faceQuats) {
        const dot = ref[0] * q[0] + ref[1] * q[1] + ref[2] * q[2] + ref[3] * q[3]
        const sign = dot < 0 ? -1 : 1
        qx += q[0] * sign
        qy += q[1] * sign
        qz += q[2] * sign
        qw += q[3] * sign
      }
      const len = Math.hypot(qx, qy, qz, qw)
      if (len > 1e-6) {
        avgFaceQuat = [qx / len, qy / len, qz / len, qw / len]
      }
    }

    this.reset()
    return {
      ready: true,
      count: this.targetFrames,
      total: this.targetFrames,
      avgWorld,
      avgFaceQuat,
    }
  }
}

type FkNode = {
  id: string
  role: HumanoidRole
  parent?: string
  restPosition: THREE.Vector3
  length: number
  localQuat: THREE.Quaternion
  worldPos: THREE.Vector3
  worldQuat: THREE.Quaternion
}

function buildFk(
  rest: SkeletonJoint[],
  bind: RigBind,
  hipsLocalPos: THREE.Vector3,
  hipsLocalQuat: THREE.Quaternion,
): Map<HumanoidRole, FkNode> {
  const byId = new Map<string, FkNode>()
  for (const joint of rest) {
    const rig = bind.byRole.get(joint.role)
    byId.set(joint.id, {
      id: joint.id,
      role: joint.role,
      parent: joint.parent,
      restPosition: new THREE.Vector3(...joint.restPosition),
      length: rig?.length ?? 0.16,
      localQuat: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(joint.restRotation[0], joint.restRotation[1], joint.restRotation[2], 'XYZ'),
      ),
      worldPos: new THREE.Vector3(),
      worldQuat: new THREE.Quaternion(),
    })
  }
  const hips = [...byId.values()].find((node) => node.role === 'hips')
  if (hips) {
    hips.worldPos.copy(hipsLocalPos)
    hips.worldQuat.copy(hipsLocalQuat)
    hips.localQuat.copy(hipsLocalQuat)
  }
  const byRole = new Map<HumanoidRole, FkNode>()
  for (const node of byId.values()) byRole.set(node.role, node)
  refreshFk(byRole)
  return byRole
}

function refreshFk(nodes: Map<HumanoidRole, FkNode>): void {
  const list = [...nodes.values()]
  const byId = new Map(list.map((node) => [node.id, node]))
  for (let pass = 0; pass < list.length; pass++) {
    for (const node of list) {
      if (node.role === 'hips') continue
      const parent = node.parent ? byId.get(node.parent) : undefined
      if (!parent) continue
      node.worldPos.copy(node.restPosition).applyQuaternion(parent.worldQuat).add(parent.worldPos)
      node.worldQuat.copy(parent.worldQuat).multiply(node.localQuat)
    }
  }
}

function setLocal(node: FkNode, quat: THREE.Quaternion, parent: FkNode | undefined): void {
  node.localQuat.copy(quat)
  if (!parent) {
    node.worldQuat.copy(quat)
    return
  }
  node.worldQuat.copy(parent.worldQuat).multiply(quat)
}

function poseOf(node: FkNode, position?: [number, number, number]): JointPose {
  return {
    id: node.id,
    quaternion: [node.localQuat.x, node.localQuat.y, node.localQuat.z, node.localQuat.w],
    ...(position ? { position } : {}),
  }
}

function limbIk(
  nodes: Map<HumanoidRole, FkNode>,
  upperRole: HumanoidRole,
  lowerRole: HumanoidRole,
  personRoot: THREE.Vector3,
  personMid: THREE.Vector3,
  personTip: THREE.Vector3,
  poleWorld: THREE.Vector3,
): void {
  const upper = nodes.get(upperRole)
  const lower = nodes.get(lowerRole)
  if (!upper || !lower) return
  const parent = [...nodes.values()].find((node) => node.id === upper.parent)
  if (!parent) return
  refreshFk(nodes)
  const personLen = personRoot.distanceTo(personTip)
  const modelLen = Math.max(0.08, upper.length + lower.length)
  const reach = THREE.MathUtils.clamp(personLen / Math.max(1e-4, personRoot.distanceTo(personMid) + personMid.distanceTo(personTip)), 0.35, 1.15)
  _dir.copy(personTip).sub(personRoot)
  if (_dir.lengthSq() < 1e-8) return
  _target.copy(upper.worldPos).addScaledVector(_dir.normalize(), modelLen * reach)
  _pole.copy(poleWorld)
  const ik = twoBoneIk(
    upper.worldPos,
    _target,
    _pole,
    upper.length,
    lower.length,
    parent.worldQuat,
    restAxis(upper.role),
  )
  setLocal(upper, ik.upper, parent)
  setLocal(lower, ik.lower, upper)
}

function palmQuat(points: MocapPoint[], side: 'l' | 'r', mirror: boolean): THREE.Quaternion | null {
  if (points.length < 21) return null
  const wrist = threeAt(points, HAND_INDEX.wrist, mirror)
  const index = threeAt(points, HAND_INDEX.indexMcp, mirror)
  const middle = threeAt(points, HAND_INDEX.middleMcp, mirror)
  const pinky = threeAt(points, HAND_INDEX.pinkyMcp, mirror)
  _dir.copy(middle).sub(wrist)
  if (_dir.lengthSq() < 1e-8) return null
  _dir.normalize()
  if (side === 'l') _right.copy(index).sub(pinky)
  else _right.copy(pinky).sub(index)
  _right.addScaledVector(_dir, -_right.dot(_dir))
  if (_right.lengthSq() < 1e-8) return null
  _right.normalize()
  _up.copy(_dir).negate()
  _forward.crossVectors(_right, _up)
  if (_forward.lengthSq() < 1e-8) return null
  _forward.normalize()
  _right.crossVectors(_up, _forward).normalize()
  _mat.makeBasis(_right, _up, _forward)
  return _palmQ.setFromRotationMatrix(_mat).clone()
}

function applyPalm(
  nodes: Map<HumanoidRole, FkNode>,
  side: 'l' | 'r',
  points: MocapPoint[] | undefined,
  mirror: boolean,
): boolean {
  if (!points?.length) return false
  const palm = palmQuat(points, side, mirror)
  if (!palm) return false
  const wristRole = side === 'l' ? 'wrist-l' : 'wrist-r'
  const handRole = side === 'l' ? 'hand-l' : 'hand-r'
  const node = nodes.get(wristRole) ?? nodes.get(handRole)
  if (!node) return false
  const parent = node.parent ? [...nodes.values()].find((entry) => entry.id === node.parent) : undefined
  if (!parent) return false
  _parentQ.copy(parent.worldQuat).invert().multiply(palm)
  setLocal(node, _parentQ, parent)
  const hand = nodes.get(handRole)
  if (hand && hand !== node) hand.localQuat.identity()
  return true
}

export function retargetPose(
  world: MocapPoint[],
  rest: SkeletonJoint[],
  bind: RigBind,
  calib: MocapCalib,
  hipsRestPos: [number, number, number],
  hands?: TrackedHand[],
  liveFaceQuat?: [number, number, number, number],
): JointPose[] | null {
  if (!world.length) return null
  const mirror = calib.mirror
  const person = bodyFrame(world, mirror)
  if (!person) return null
  const hipsRest = new THREE.Vector3(...hipsRestPos)
  const restOrigin = bodyFrame(calib.rest, mirror)?.origin ?? person.origin
  _pos.copy(hipsRest)
  if (calib.root === 'hips' && person.kind === 'hips') {
    _pos.x += (person.origin.x - restOrigin.x) * calib.scale * 0.45
    _pos.y += (person.origin.y - restOrigin.y) * calib.scale
    _pos.z += (person.origin.z - restOrigin.z) * calib.scale * 0.45
  }

  const hipsRestJoint = rest.find((joint) => joint.role === 'hips')
  if (hipsRestJoint) {
    _parentQ.setFromEuler(
      new THREE.Euler(hipsRestJoint.restRotation[0], hipsRestJoint.restRotation[1], hipsRestJoint.restRotation[2], 'XYZ'),
    )
  } else {
    _parentQ.identity()
  }
  if (person.kind === calib.root) {
    const calibQuat = calib.hipQuat ?? [0, 0, 0, 1]
    _invHip.set(calibQuat[0], calibQuat[1], calibQuat[2], calibQuat[3]).invert()
    _hipQ.copy(person.quat).multiply(_invHip).multiply(_parentQ)
  } else {
    _hipQ.copy(_parentQ)
  }

  const nodes = buildFk(rest, bind, _pos, _hipQ)
  const hips = nodes.get('hips')
  const spine = nodes.get('spine')
  const neck = nodes.get('neck')
  const head = nodes.get('head')
  if (!hips || !spine || !head) return null
  const headParent = neck ?? spine
  hips.worldPos.copy(_pos)
  hips.worldQuat.copy(_hipQ)
  hips.localQuat.copy(_hipQ)

  if (seenChain(world, POSE_INDEX.leftShoulder, POSE_INDEX.rightShoulder)) {
    const midShoulder = midpoint(
      threeAt(world, POSE_INDEX.leftShoulder, mirror),
      threeAt(world, POSE_INDEX.rightShoulder, mirror),
    )
    _dir.copy(midShoulder).sub(person.origin)
    if (_dir.lengthSq() > 1e-8) {
      _invHip.copy(hips.worldQuat).invert()
      const local = _dir.clone().applyQuaternion(_invHip)
      setLocal(spine, quatAim(restAxis('spine'), local), hips)
    }
  }

  refreshFk(nodes)
  const useFaceMatrix = Boolean(liveFaceQuat && calib.faceHeadQuat)
  const liveHead = useFaceMatrix && liveFaceQuat
    ? new THREE.Quaternion(liveFaceQuat[0], liveFaceQuat[1], liveFaceQuat[2], liveFaceQuat[3])
    : headFrame(world, mirror)
  if (liveHead) {
    const calibHead = useFaceMatrix && calib.faceHeadQuat
      ? calib.faceHeadQuat
      : calib.headQuat ?? [0, 0, 0, 1]
    _invHip.set(calibHead[0], calibHead[1], calibHead[2], calibHead[3]).invert()
    // Head orientation delta in world space relative to calibrated neutral gaze.
    const worldHeadDelta = _headQ.copy(liveHead).multiply(_invHip).clone()
    if (neck) {
      // Split ~30% of head turn/nod onto the neck for natural follow-through.
      const neckRestJoint = rest.find((joint) => joint.role === 'neck')
      if (neckRestJoint) {
        _neckRestQ.setFromEuler(new THREE.Euler(...neckRestJoint.restRotation))
      } else {
        _neckRestQ.identity()
      }
      _neckDeltaQ.identity().slerp(worldHeadDelta, 0.3)
      _neckAimQ.copy(spine.worldQuat).invert().multiply(_neckDeltaQ).multiply(spine.worldQuat).multiply(_neckRestQ)
      setLocal(neck, _neckAimQ, spine)
      refreshFk(nodes)
    }
    _parentQ.copy(headParent.worldQuat).invert().multiply(worldHeadDelta)
    const headRest = rest.find((joint) => joint.role === 'head')
    if (headRest) {
      _headQ.setFromEuler(new THREE.Euler(...headRest.restRotation))
      _parentQ.multiply(_headQ)
    }
    setLocal(head, _parentQ, headParent)
  }

  _forward.set(0, 0, 1).applyQuaternion(hips.worldQuat)
  if (seenChain(world, POSE_INDEX.leftShoulder, POSE_INDEX.leftElbow, POSE_INDEX.leftWrist)) {
    const leftEl = threeAt(world, POSE_INDEX.leftElbow, mirror)
    limbIk(
      nodes,
      'upperArm-l',
      'lowerArm-l',
      threeAt(world, POSE_INDEX.leftShoulder, mirror),
      leftEl,
      threeAt(world, POSE_INDEX.leftWrist, mirror),
      leftEl.clone().addScaledVector(_forward, -0.4),
    )
  }
  if (seenChain(world, POSE_INDEX.rightShoulder, POSE_INDEX.rightElbow, POSE_INDEX.rightWrist)) {
    const rightEl = threeAt(world, POSE_INDEX.rightElbow, mirror)
    limbIk(
      nodes,
      'upperArm-r',
      'lowerArm-r',
      threeAt(world, POSE_INDEX.rightShoulder, mirror),
      rightEl,
      threeAt(world, POSE_INDEX.rightWrist, mirror),
      rightEl.clone().addScaledVector(_forward, -0.4),
    )
  }
  if (seenChain(world, POSE_INDEX.leftHip, POSE_INDEX.leftKnee, POSE_INDEX.leftAnkle)) {
    const leftKnee = threeAt(world, POSE_INDEX.leftKnee, mirror)
    limbIk(
      nodes,
      'upperLeg-l',
      'lowerLeg-l',
      threeAt(world, POSE_INDEX.leftHip, mirror),
      leftKnee,
      threeAt(world, POSE_INDEX.leftAnkle, mirror),
      leftKnee.clone().addScaledVector(_forward, 0.45),
    )
  }
  if (seenChain(world, POSE_INDEX.rightHip, POSE_INDEX.rightKnee, POSE_INDEX.rightAnkle)) {
    const rightKnee = threeAt(world, POSE_INDEX.rightKnee, mirror)
    limbIk(
      nodes,
      'upperLeg-r',
      'lowerLeg-r',
      threeAt(world, POSE_INDEX.rightHip, mirror),
      rightKnee,
      threeAt(world, POSE_INDEX.rightAnkle, mirror),
      rightKnee.clone().addScaledVector(_forward, 0.45),
    )
  }

  refreshFk(nodes)
  const bySide: Partial<Record<'l' | 'r', MocapPoint[]>> = {}
  for (const hand of hands ?? []) bySide[hand.side] = hand.world
  const trackedL = applyPalm(nodes, 'l', bySide.l, mirror)
  const trackedR = applyPalm(nodes, 'r', bySide.r, mirror)
  refreshFk(nodes)
  for (const footRole of ['foot-l', 'foot-r', 'hand-l', 'hand-r'] as const) {
    if (footRole === 'hand-l' && trackedL) continue
    if (footRole === 'hand-r' && trackedR) continue
    const node = nodes.get(footRole)
    if (!node) continue
    node.localQuat.identity()
  }

  const poses: JointPose[] = []
  for (const node of nodes.values()) {
    poses.push(
      poseOf(
        node,
        node.role === 'hips' ? [hips.worldPos.x, hips.worldPos.y, hips.worldPos.z] : undefined,
      ),
    )
  }
  return poses
}

export function modelShoulderWidthFromJoints(rest: SkeletonJoint[]): number {
  const left = rest.find((joint) => joint.role === 'upperArm-l')
  const right = rest.find((joint) => joint.role === 'upperArm-r')
  if (!left || !right) return 0.28
  return Math.max(
    0.12,
    Math.hypot(
      left.restPosition[0] - right.restPosition[0],
      left.restPosition[1] - right.restPosition[1],
      left.restPosition[2] - right.restPosition[2],
    ),
  )
}

export function modelHeightFromJoints(rest: SkeletonJoint[]): number {
  const hips = rest.find((joint) => joint.role === 'hips')
  const head = rest.find((joint) => joint.role === 'head')
  const spine = rest.find((joint) => joint.role === 'spine')
  if (!hips || !head) return 1.2
  let y = hips.restPosition[1]
  if (spine) y += spine.restPosition[1] + Math.abs(head.restPosition[1])
  else y += Math.abs(head.restPosition[1])
  return Math.max(0.4, y)
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function blendScore(shapes: Record<string, number>, name: string): number {
  return clamp01(shapes[name] ?? 0)
}

export function faceDriveFromBlendshapes(
  shapes: Record<string, number>,
  mirror = true,
): FaceDrive {
  const L = mirror ? 'Right' : 'Left'
  const R = mirror ? 'Left' : 'Right'
  return {
    blinkL: Math.max(blendScore(shapes, `eyeBlink${L}`), blendScore(shapes, `eyeSquint${L}`) * 0.45),
    blinkR: Math.max(blendScore(shapes, `eyeBlink${R}`), blendScore(shapes, `eyeSquint${R}`) * 0.45),
    lookLX: blendScore(shapes, `eyeLookOut${L}`) - blendScore(shapes, `eyeLookIn${L}`),
    lookLY: blendScore(shapes, `eyeLookUp${L}`) - blendScore(shapes, `eyeLookDown${L}`),
    lookRX: blendScore(shapes, `eyeLookOut${R}`) - blendScore(shapes, `eyeLookIn${R}`),
    lookRY: blendScore(shapes, `eyeLookUp${R}`) - blendScore(shapes, `eyeLookDown${R}`),
    jaw: Math.max(blendScore(shapes, 'jawOpen'), blendScore(shapes, 'mouthFunnel') * 0.55),
    smile: Math.max(blendScore(shapes, `mouthSmile${L}`), blendScore(shapes, `mouthSmile${R}`)),
    browL: blendScore(shapes, 'browInnerUp') + blendScore(shapes, `browOuterUp${L}`) - blendScore(shapes, `browDown${L}`),
    browR: blendScore(shapes, 'browInnerUp') + blendScore(shapes, `browOuterUp${R}`) - blendScore(shapes, `browDown${R}`),
  }
}

function poseOfPart(
  part: ModelPart,
  extra?: THREE.Euler,
  position?: [number, number, number],
  scale?: [number, number, number],
): JointPose {
  _faceE.set(part.rotation[0], part.rotation[1], part.rotation[2], 'XYZ')
  _faceQ.setFromEuler(_faceE)
  if (extra) {
    _faceQ.multiply(new THREE.Quaternion().setFromEuler(extra))
  }
  return {
    id: part.id,
    quaternion: [_faceQ.x, _faceQ.y, _faceQ.z, _faceQ.w],
    position: position ?? [part.position[0], part.position[1], part.position[2]],
    ...(scale ? { scale } : {}),
  }
}

export function retargetFace(
  drive: FaceDrive,
  parts: ModelPart[],
): JointPose[] {
  const byId = new Map(parts.map((part) => [part.id, part]))
  const poses: JointPose[] = []
  const pupilL = byId.get('pupil-l')
  if (pupilL) {
    poses.push(
      poseOfPart(pupilL, undefined, [
        pupilL.position[0] - drive.lookLX * 0.012,
        pupilL.position[1] + drive.lookLY * 0.01,
        pupilL.position[2],
      ]),
    )
  }
  const pupilR = byId.get('pupil-r')
  if (pupilR) {
    poses.push(
      poseOfPart(pupilR, undefined, [
        pupilR.position[0] + drive.lookRX * 0.012,
        pupilR.position[1] + drive.lookRY * 0.01,
        pupilR.position[2],
      ]),
    )
  }
  const lidL = byId.get('lid-l')
  if (lidL) poses.push(poseOfPart(lidL, new THREE.Euler(drive.blinkL * 1.05, 0, 0)))
  const lidR = byId.get('lid-r')
  if (lidR) poses.push(poseOfPart(lidR, new THREE.Euler(drive.blinkR * 1.05, 0, 0)))
  const browL = byId.get('brow-l')
  if (browL) {
    poses.push(
      poseOfPart(browL, undefined, [
        browL.position[0],
        browL.position[1] + drive.browL * 0.018,
        browL.position[2],
      ]),
    )
  }
  const browR = byId.get('brow-r')
  if (browR) {
    poses.push(
      poseOfPart(browR, undefined, [
        browR.position[0],
        browR.position[1] + drive.browR * 0.018,
        browR.position[2],
      ]),
    )
  }
  const jaw = byId.get('jaw')
  if (jaw) poses.push(poseOfPart(jaw, new THREE.Euler(drive.jaw * 0.55, 0, 0)))
  const lipUpper = byId.get('lip-upper')
  if (lipUpper) {
    poses.push(
      poseOfPart(
        lipUpper,
        new THREE.Euler(-drive.jaw * 0.1, 0, 0),
        [
          lipUpper.position[0],
          lipUpper.position[1] + drive.smile * 0.004 + drive.jaw * 0.003,
          lipUpper.position[2],
        ],
        [1 + drive.smile * 0.18, 1, 1],
      ),
    )
  }
  const mouth = byId.get('mouth')
  if (mouth) {
    poses.push(
      poseOfPart(
        mouth,
        undefined,
        [
          mouth.position[0],
          mouth.position[1] + drive.smile * 0.004,
          mouth.position[2],
        ],
        [1 + drive.smile * 0.18, 1, 1],
      ),
    )
  }
  const cavity = byId.get('mouth-cavity')
  if (cavity) {
    poses.push(poseOfPart(cavity, undefined, undefined, [1 + drive.smile * 0.08, 1 + drive.jaw * 1.8, 1]))
  }
  const throat = byId.get('throat')
  if (throat) {
    poses.push(poseOfPart(throat, undefined, undefined, [1, 1 + drive.jaw * 0.7, 1]))
  }
  const tongue = byId.get('tongue')
  if (tongue) {
    poses.push(
      poseOfPart(tongue, undefined, [
        tongue.position[0],
        tongue.position[1],
        tongue.position[2] + drive.jaw * 0.01,
      ]),
    )
  }
  return poses
}

export function faceRestPoses(parts: ModelPart[]): JointPose[] {
  return retargetFace(REST_FACE, parts)
}

function chainCurl(points: MocapPoint[], a: number, b: number, c: number, d: number, mirror: boolean): number {
  const pa = threeAt(points, a, mirror)
  const pb = threeAt(points, b, mirror)
  const pc = threeAt(points, c, mirror)
  const pd = threeAt(points, d, mirror)
  const mcp = Math.max(0, Math.PI - pa.clone().sub(pb).angleTo(pc.clone().sub(pb)))
  const pip = Math.max(0, Math.PI - pb.clone().sub(pc).angleTo(pd.clone().sub(pc)))
  return Math.min(1.45, mcp * 0.55 + pip * 0.45)
}

export function retargetHands(
  hands: TrackedHand[] | undefined,
  parts: ModelPart[],
  mirror = true,
): JointPose[] {
  const byId = new Map(parts.map((part) => [part.id, part]))
  const bySide: Partial<Record<'l' | 'r', MocapPoint[]>> = {}
  for (const hand of hands ?? []) bySide[hand.side] = hand.world
  const poses: JointPose[] = []
  for (const side of ['l', 'r'] as const) {
    const world = bySide[side]
    for (const chain of FINGER_CHAINS) {
      const part = byId.get(`finger-${side}-${chain.id}`)
      if (!part) continue
      const curl = world ? chainCurl(world, chain.mcp, chain.pip, chain.dip, chain.tip, mirror) : 0
      poses.push(poseOfPart(part, new THREE.Euler(curl, 0, 0)))
    }
    const thumb = byId.get(`thumb-${side}`)
    if (thumb) {
      const curl = world
        ? chainCurl(world, HAND_INDEX.thumbCmc, HAND_INDEX.thumbMcp, HAND_INDEX.thumbIp, HAND_INDEX.thumbTip, mirror)
        : 0
      poses.push(poseOfPart(thumb, new THREE.Euler(curl * 0.85, 0, 0)))
    }
  }
  return poses
}

export function handRestPoses(parts: ModelPart[]): JointPose[] {
  return retargetHands(undefined, parts)
}

function drawFaceRing(
  ctx: CanvasRenderingContext2D,
  points: MocapPoint[],
  ring: number[],
  width: number,
  height: number,
): void {
  if (ring.length < 2) return
  ctx.beginPath()
  let started = false
  for (const index of ring) {
    const point = points[index]
    if (!point || point.vis < 0.2) continue
    const x = point.x * width
    const y = point.y * height
    if (!started) {
      ctx.moveTo(x, y)
      started = true
    } else {
      ctx.lineTo(x, y)
    }
  }
  if (started) ctx.stroke()
}

function drawHandLinks(
  ctx: CanvasRenderingContext2D,
  points: MocapPoint[],
  width: number,
  height: number,
  stroke: string,
  fill: string,
): void {
  ctx.lineWidth = 2
  ctx.strokeStyle = stroke
  ctx.fillStyle = fill
  for (const [a, b] of HAND_LINKS) {
    const pa = points[a]
    const pb = points[b]
    if (!pa || !pb) continue
    ctx.beginPath()
    ctx.moveTo(pa.x * width, pa.y * height)
    ctx.lineTo(pb.x * width, pb.y * height)
    ctx.stroke()
  }
  for (const point of points) {
    ctx.beginPath()
    ctx.arc(point.x * width, point.y * height, 2.2, 0, Math.PI * 2)
    ctx.fill()
  }
}

export function drawPosePreview(
  ctx: CanvasRenderingContext2D,
  points: MocapPoint[],
  width: number,
  height: number,
  face?: MocapPoint[],
  hands?: TrackedHand[],
): void {
  ctx.clearRect(0, 0, width, height)
  if (points.length >= 15) {
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(122, 215, 255, 0.9)'
    ctx.fillStyle = 'rgba(255, 180, 84, 0.95)'
    for (const [a, b] of POSE_LINKS) {
      const pa = points[a]
      const pb = points[b]
      if (!pa || !pb || pa.vis < 0.3 || pb.vis < 0.3) continue
      ctx.beginPath()
      ctx.moveTo(pa.x * width, pa.y * height)
      ctx.lineTo(pb.x * width, pb.y * height)
      ctx.stroke()
    }
    for (const point of points) {
      if (point.vis < 0.3) continue
      ctx.beginPath()
      ctx.arc(point.x * width, point.y * height, 3.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  if (face?.length) {
    ctx.lineWidth = 1.6
    ctx.strokeStyle = 'rgba(255, 196, 140, 0.95)'
    ctx.fillStyle = 'rgba(255, 214, 170, 0.95)'
    drawFaceRing(ctx, face, FACE_OVAL, width, height)
    drawFaceRing(ctx, face, FACE_LIPS, width, height)
    drawFaceRing(ctx, face, FACE_LEFT_EYE, width, height)
    drawFaceRing(ctx, face, FACE_RIGHT_EYE, width, height)
    drawFaceRing(ctx, face, FACE_LEFT_BROW, width, height)
    drawFaceRing(ctx, face, FACE_RIGHT_BROW, width, height)
    drawFaceRing(ctx, face, FACE_NOSE, width, height)
    for (const point of face) {
      if (point.vis < 0.2) continue
      ctx.beginPath()
      ctx.arc(point.x * width, point.y * height, 1.4, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  if (!hands?.length) return
  for (const hand of hands) {
    const left = hand.side === 'l'
    drawHandLinks(
      ctx,
      hand.image,
      width,
      height,
      left ? 'rgba(120, 255, 170, 0.95)' : 'rgba(255, 150, 210, 0.95)',
      left ? 'rgba(180, 255, 210, 0.95)' : 'rgba(255, 190, 225, 0.95)',
    )
  }
}

function publicPath(path: string): string {
  const base = import.meta.env.BASE_URL ?? './'
  return `${base.replace(/\/?$/, '/')}${path}`
}

function wasmUrl(): string {
  return publicPath('mediapipe/wasm')
}

const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm'
const POSE_MODEL_CDNS: Record<PoseQuality, string> = {
  lite: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
  heavy: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task',
}
const FACE_MODEL_CDN =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
const HAND_MODEL_CDN =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

function isTaskZip(buf: Uint8Array, minBytes = 1_000_000): boolean {
  if (buf.length < minBytes) return false
  return (
    (buf[0] === 0x50 && buf[1] === 0x4b) ||
    (buf[2] === 0x50 && buf[3] === 0x4b)
  )
}

async function resolveWasmPath(): Promise<string> {
  const local = wasmUrl()
  try {
    const res = await fetch(`${local}/vision_wasm_internal.js`, { method: 'HEAD' })
    const type = res.headers.get('content-type') ?? ''
    if (res.ok && !type.includes('text/html')) return local
  } catch {
    /* use CDN */
  }
  return WASM_CDN
}

function modelUrl(quality: PoseQuality): string {
  return publicPath(`mocap/pose_landmarker_${quality}.task`)
}

function faceModelUrl(): string {
  return publicPath('mocap/face_landmarker.task')
}

function handModelUrl(): string {
  return publicPath('mocap/hand_landmarker.task')
}

const cachedModels: Partial<Record<PoseQuality, Uint8Array>> = {}
let cachedFaceModel: Uint8Array | null = null
let cachedHandModel: Uint8Array | null = null

async function loadTaskBuffer(urls: string[], minBytes = 1_000_000): Promise<Uint8Array | null> {
  for (const url of urls) {
    try {
      const res = await fetch(url)
      if (!res.ok) continue
      const type = res.headers.get('content-type') ?? ''
      if (type.includes('text/html')) continue
      const buf = new Uint8Array(await res.arrayBuffer())
      if (!isTaskZip(buf, minBytes)) continue
      return buf
    } catch {
      /* try next */
    }
  }
  return null
}

async function loadModelBuffer(
  quality: PoseQuality,
): Promise<{ buffer: Uint8Array; actualQuality: PoseQuality }> {
  const tiers: PoseQuality[] =
    quality === 'heavy'
      ? ['heavy', 'full', 'lite']
      : quality === 'full'
        ? ['full', 'lite']
        : ['lite']
  for (const tier of tiers) {
    const cached = cachedModels[tier]
    if (cached) return { buffer: cached, actualQuality: tier }
    const buf = await loadTaskBuffer([modelUrl(tier), POSE_MODEL_CDNS[tier]])
    if (buf) {
      cachedModels[tier] = buf
      return { buffer: buf, actualQuality: tier }
    }
  }
  throw new Error(
    'Could not load the pose model. Check the network, then try Capture again.',
  )
}

function alphaFor(cutoff: number, dt: number): number {
  const r = 2 * Math.PI * cutoff * dt
  return r / (r + 1)
}

class OneEuroScalar {
  private xPrev = 0
  private dxPrev = 0
  private tPrev = -1

  reset(): void {
    this.tPrev = -1
  }

  filter(x: number, tSec: number, minCutoff: number, beta: number, dCutoff = 1): number {
    if (this.tPrev < 0) {
      this.xPrev = x
      this.dxPrev = 0
      this.tPrev = tSec
      return x
    }
    const dt = Math.max(1e-3, Math.min(0.25, tSec - this.tPrev))
    this.tPrev = tSec
    const dx = (x - this.xPrev) / dt
    const edx = this.dxPrev + alphaFor(dCutoff, dt) * (dx - this.dxPrev)
    this.dxPrev = edx
    const cutoff = minCutoff + beta * Math.abs(edx)
    const a = alphaFor(cutoff, dt)
    const out = this.xPrev + a * (x - this.xPrev)
    this.xPrev = out
    return out
  }
}

type PointFilter = {
  x: OneEuroScalar
  y: OneEuroScalar
  z: OneEuroScalar
  lastSeenMs: number
  lastPoint: MocapPoint
}

function makePointFilter(): PointFilter {
  return {
    x: new OneEuroScalar(),
    y: new OneEuroScalar(),
    z: new OneEuroScalar(),
    lastSeenMs: -1,
    lastPoint: { x: 0, y: 0, z: 0, vis: 0 },
  }
}

const SMOOTH_PARAMS: Record<
  Exclude<MocapSmoothing, 'off'>,
  { bodyMin: number; bodyBeta: number; faceMin: number; faceBeta: number; holdMs: number }
> = {
  light: { bodyMin: 2.0, bodyBeta: 0.4, faceMin: 3.2, faceBeta: 0.55, holdMs: 160 },
  smooth: { bodyMin: 1.0, bodyBeta: 0.16, faceMin: 1.9, faceBeta: 0.28, holdMs: 220 },
}

export class MocapSmoother {
  private worldFilters: PointFilter[] = []
  private handFilters: Record<'l' | 'r', PointFilter[]> = { l: [], r: [] }
  private lastHand: Partial<Record<'l' | 'r', { hand: TrackedHand; timeMs: number }>> = {}
  private blendFilters = new Map<string, OneEuroScalar>()
  private faceQuatPrev: THREE.Quaternion | null = null
  private faceQuatTimeMs = -1

  reset(): void {
    this.worldFilters = []
    this.handFilters = { l: [], r: [] }
    this.lastHand = {}
    this.blendFilters.clear()
    this.faceQuatPrev = null
    this.faceQuatTimeMs = -1
  }

  apply(frame: LandmarkFrame, mode: MocapSmoothing, nowMs = performance.now()): LandmarkFrame {
    if (mode === 'off') return frame
    const params = SMOOTH_PARAMS[mode]
    const tSec = nowMs / 1000

    const world: MocapPoint[] = frame.world.map((pt, idx) => {
      while (this.worldFilters.length <= idx) this.worldFilters.push(makePointFilter())
      const f = this.worldFilters[idx]
      if (pt.vis >= VIS_MIN) {
        const next: MocapPoint = {
          x: f.x.filter(pt.x, tSec, params.bodyMin, params.bodyBeta),
          y: f.y.filter(pt.y, tSec, params.bodyMin, params.bodyBeta),
          z: f.z.filter(pt.z, tSec, params.bodyMin, params.bodyBeta),
          vis: pt.vis,
        }
        f.lastSeenMs = nowMs
        f.lastPoint = next
        return next
      }
      if (f.lastSeenMs >= 0 && nowMs - f.lastSeenMs <= params.holdMs) {
        return { ...f.lastPoint, vis: Math.max(VIS_MIN, f.lastPoint.vis * 0.9) }
      }
      f.x.reset()
      f.y.reset()
      f.z.reset()
      return pt
    })

    let faceQuat = frame.faceQuat
    if (faceQuat) {
      const target = new THREE.Quaternion(faceQuat[0], faceQuat[1], faceQuat[2], faceQuat[3])
      if (this.faceQuatPrev && this.faceQuatTimeMs >= 0) {
        const dt = Math.max(1e-3, Math.min(0.25, (nowMs - this.faceQuatTimeMs) / 1000))
        const angle = this.faceQuatPrev.angleTo(target)
        const speed = angle / dt
        const cutoff = params.faceMin + params.faceBeta * speed * 2.5
        const a = alphaFor(cutoff, dt)
        this.faceQuatPrev.slerp(target, a).normalize()
      } else {
        this.faceQuatPrev = target.clone()
      }
      this.faceQuatTimeMs = nowMs
      faceQuat = [this.faceQuatPrev.x, this.faceQuatPrev.y, this.faceQuatPrev.z, this.faceQuatPrev.w]
    } else if (this.faceQuatTimeMs >= 0 && nowMs - this.faceQuatTimeMs <= params.holdMs && this.faceQuatPrev) {
      faceQuat = [this.faceQuatPrev.x, this.faceQuatPrev.y, this.faceQuatPrev.z, this.faceQuatPrev.w]
    } else {
      this.faceQuatPrev = null
    }

    let blendshapes = frame.blendshapes
    if (blendshapes) {
      const smoothed: Record<string, number> = {}
      for (const [key, val] of Object.entries(blendshapes)) {
        let f = this.blendFilters.get(key)
        if (!f) {
          f = new OneEuroScalar()
          this.blendFilters.set(key, f)
        }
        smoothed[key] = clamp01(f.filter(val, tSec, params.faceMin, params.faceBeta))
      }
      blendshapes = smoothed
    }

    const bySide: Partial<Record<'l' | 'r', TrackedHand>> = {}
    for (const hand of frame.hands ?? []) bySide[hand.side] = hand
    const hands: TrackedHand[] = []
    for (const side of ['l', 'r'] as const) {
      const raw = bySide[side]
      if (raw) {
        const list = this.handFilters[side]
        const smoothedWorld = raw.world.map((pt, idx) => {
          while (list.length <= idx) list.push(makePointFilter())
          const f = list[idx]
          return {
            x: f.x.filter(pt.x, tSec, params.faceMin, params.faceBeta),
            y: f.y.filter(pt.y, tSec, params.faceMin, params.faceBeta),
            z: f.z.filter(pt.z, tSec, params.faceMin, params.faceBeta),
            vis: pt.vis,
          }
        })
        const tracked: TrackedHand = { side, image: raw.image, world: smoothedWorld }
        this.lastHand[side] = { hand: tracked, timeMs: nowMs }
        hands.push(tracked)
      } else {
        const prev = this.lastHand[side]
        if (prev && nowMs - prev.timeMs <= params.holdMs) {
          hands.push(prev.hand)
        } else {
          for (const f of this.handFilters[side]) {
            f.x.reset()
            f.y.reset()
            f.z.reset()
          }
          delete this.lastHand[side]
        }
      }
    }

    return {
      ...frame,
      world,
      ...(faceQuat ? { faceQuat } : {}),
      ...(blendshapes ? { blendshapes } : {}),
      ...(hands.length ? { hands } : {}),
    }
  }
}

async function loadFaceModelBuffer(): Promise<Uint8Array | null> {
  if (cachedFaceModel) return cachedFaceModel
  const buf = await loadTaskBuffer([faceModelUrl(), FACE_MODEL_CDN], 800_000)
  if (!buf) return null
  cachedFaceModel = buf
  return buf
}

async function loadHandModelBuffer(): Promise<Uint8Array | null> {
  if (cachedHandModel) return cachedHandModel
  const buf = await loadTaskBuffer([handModelUrl(), HAND_MODEL_CDN], 1_000_000)
  if (!buf) return null
  cachedHandModel = buf
  return buf
}

function handednessName(
  list: { categoryName?: string; score?: number }[][] | undefined,
  index: number,
): { name: string; score: number } | null {
  const entry = list?.[index]
  const cat = Array.isArray(entry) ? entry[0] : entry
  if (!cat?.categoryName) return null
  return { name: cat.categoryName, score: cat.score ?? 0 }
}

function assignHands(
  imageHands: MocapPoint[][],
  worldHands: MocapPoint[][],
  handedness: { categoryName?: string; score?: number }[][] | undefined,
  poseImage: MocapPoint[],
): TrackedHand[] {
  const slots: Partial<Record<'l' | 'r', TrackedHand & { score: number }>> = {}
  const leftWrist = poseImage[POSE_INDEX.leftWrist]
  const rightWrist = poseImage[POSE_INDEX.rightWrist]
  for (let i = 0; i < Math.max(imageHands.length, worldHands.length); i++) {
    const image = imageHands[i]
    const world = worldHands[i] ?? image
    if (!image?.length) continue
    const labeled = handednessName(handedness, i)
    let side: 'l' | 'r' | undefined =
      labeled?.name === 'Left' ? 'l' : labeled?.name === 'Right' ? 'r' : undefined
    const wrist = image[0]
    if (!side && wrist && leftWrist && rightWrist) {
      const dL = (wrist.x - leftWrist.x) ** 2 + (wrist.y - leftWrist.y) ** 2
      const dR = (wrist.x - rightWrist.x) ** 2 + (wrist.y - rightWrist.y) ** 2
      side = dL <= dR ? 'l' : 'r'
    }
    if (!side) continue
    const score = labeled?.score ?? 0.5
    const prior = slots[side]
    if (prior && prior.score >= score) continue
    slots[side] = { side, image, world, score }
  }
  const tracked: TrackedHand[] = []
  if (slots.l) tracked.push({ side: 'l', image: slots.l.image, world: slots.l.world })
  if (slots.r) tracked.push({ side: 'r', image: slots.r.image, world: slots.r.world })
  return tracked
}

function wrapMocapError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err)
  if (/zip archive|TasksStatus=.?104|not ok/i.test(msg)) {
    return new Error(
      'Pose model failed to load. Meshbench needs pose_landmarker_lite.task — try Capture again after the model finishes downloading.',
    )
  }
  return err instanceof Error ? err : new Error(msg)
}

export type MocapCamera = {
  deviceId: string
  label: string
}

export async function listMocapCameras(): Promise<MocapCamera[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  const devices = await navigator.mediaDevices.enumerateDevices()
  const seenIds = new Set<string>()
  const cameras: MocapCamera[] = []
  for (const device of devices) {
    if (device.kind !== 'videoinput' || !device.deviceId || seenIds.has(device.deviceId)) continue
    seenIds.add(device.deviceId)
    cameras.push({
      deviceId: device.deviceId,
      label: device.label.trim() || `Camera ${cameras.length + 1}`,
    })
  }
  return cameras
}

export class PoseCapture {
  private landmarker: PoseLandmarkerHandle | null = null
  private face: FaceLandmarkerHandle | null = null
  private hands: HandLandmarkerHandle | null = null
  private stream: MediaStream | null = null
  private lastMs = 0
  private runId = 0
  private streamId = 0
  private quality: PoseQuality = 'full'
  private visionModule: typeof import('@mediapipe/tasks-vision') | null = null
  private wasmFiles: Awaited<ReturnType<typeof import('@mediapipe/tasks-vision').FilesetResolver.forVisionTasks>> | null = null

  activeDeviceId(): string {
    return this.stream?.getVideoTracks()[0]?.getSettings().deviceId ?? ''
  }

  activeQuality(): PoseQuality {
    return this.quality
  }

  private stopStream(): void {
    if (!this.stream) return
    for (const track of this.stream.getTracks()) track.stop()
    this.stream = null
  }

  private async attachCamera(
    video: HTMLVideoElement,
    deviceId: string | undefined,
    runId: number,
    streamId: number,
  ): Promise<boolean> {
    this.stopStream()
    const baseVideo: MediaTrackConstraints = {
      width: { ideal: 1280 },
      height: { ideal: 720 },
    }
    let stream: MediaStream
    if (deviceId) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { ...baseVideo, deviceId: { exact: deviceId } },
          audio: false,
        })
      } catch (err) {
        const name = err instanceof Error ? err.name : ''
        if (name === 'OverconstrainedError' || name === 'NotFoundError') {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { ...baseVideo, facingMode: 'user' },
            audio: false,
          })
        } else {
          throw err
        }
      }
    } else {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { ...baseVideo, facingMode: 'user' },
        audio: false,
      })
    }
    if (runId !== this.runId || streamId !== this.streamId) {
      for (const track of stream.getTracks()) track.stop()
      return false
    }
    this.stream = stream
    video.srcObject = stream
    video.playsInline = true
    video.muted = true
    await video.play()
    if (runId !== this.runId || streamId !== this.streamId) {
      this.stopStream()
      if (video.srcObject === stream) video.srcObject = null
      return false
    }
    return true
  }

  private async createPoseLandmarker(quality: PoseQuality, runId: number): Promise<PoseQuality> {
    const vision = this.visionModule ?? (await import('@mediapipe/tasks-vision'))
    this.visionModule = vision
    const files = this.wasmFiles ?? (await vision.FilesetResolver.forVisionTasks(await resolveWasmPath()))
    this.wasmFiles = files
    const { buffer, actualQuality } = await loadModelBuffer(quality)
    if (runId !== this.runId) return actualQuality
    const options = {
      runningMode: 'VIDEO' as const,
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    }
    let landmarker: PoseLandmarkerHandle
    try {
      landmarker = await vision.PoseLandmarker.createFromOptions(files, {
        ...options,
        baseOptions: { modelAssetBuffer: new Uint8Array(buffer), delegate: 'GPU' },
      })
    } catch {
      landmarker = await vision.PoseLandmarker.createFromOptions(files, {
        ...options,
        baseOptions: { modelAssetBuffer: new Uint8Array(buffer), delegate: 'CPU' },
      })
    }
    if (runId !== this.runId) {
      landmarker.close()
      return actualQuality
    }
    this.landmarker?.close()
    this.landmarker = landmarker
    this.quality = actualQuality
    return actualQuality
  }

  async start(
    video: HTMLVideoElement,
    deviceId?: string,
    onStream?: () => void,
    quality: PoseQuality = 'full',
  ): Promise<void> {
    await this.stop()
    const runId = ++this.runId
    const streamId = ++this.streamId
    const attached = await this.attachCamera(video, deviceId, runId, streamId)
    if (!attached) return
    onStream?.()
    try {
      await this.createPoseLandmarker(quality, runId)
      if (runId !== this.runId || !this.visionModule || !this.wasmFiles) return
      const vision = this.visionModule
      const files = this.wasmFiles
      const faceModel = await loadFaceModelBuffer()
      if (runId !== this.runId) return
      if (faceModel) {
        const faceOptions = {
          runningMode: 'VIDEO' as const,
          numFaces: 1,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
          minFaceDetectionConfidence: 0.4,
          minFacePresenceConfidence: 0.4,
          minTrackingConfidence: 0.4,
        }
        let face: FaceLandmarkerHandle | null = null
        try {
          face = await vision.FaceLandmarker.createFromOptions(files, {
            ...faceOptions,
            baseOptions: { modelAssetBuffer: new Uint8Array(faceModel), delegate: 'GPU' },
          })
        } catch {
          try {
            face = await vision.FaceLandmarker.createFromOptions(files, {
              ...faceOptions,
              baseOptions: { modelAssetBuffer: new Uint8Array(faceModel), delegate: 'CPU' },
            })
          } catch {
            face = null
          }
        }
        if (runId !== this.runId) {
          face?.close()
          return
        }
        this.face = face
      }
      const handModel = await loadHandModelBuffer()
      if (runId !== this.runId) return
      if (handModel) {
        const handOptions = {
          runningMode: 'VIDEO' as const,
          numHands: 2,
          minHandDetectionConfidence: 0.4,
          minHandPresenceConfidence: 0.4,
          minTrackingConfidence: 0.4,
        }
        let hands: HandLandmarkerHandle | null = null
        try {
          hands = await vision.HandLandmarker.createFromOptions(files, {
            ...handOptions,
            baseOptions: { modelAssetBuffer: new Uint8Array(handModel), delegate: 'GPU' },
          })
        } catch {
          try {
            hands = await vision.HandLandmarker.createFromOptions(files, {
              ...handOptions,
              baseOptions: { modelAssetBuffer: new Uint8Array(handModel), delegate: 'CPU' },
            })
          } catch {
            hands = null
          }
        }
        if (runId !== this.runId) {
          hands?.close()
          return
        }
        this.hands = hands
      }
    } catch (err) {
      if (runId !== this.runId) return
      throw wrapMocapError(err)
    }
  }

  async setQuality(quality: PoseQuality): Promise<PoseQuality> {
    const runId = this.runId
    return this.createPoseLandmarker(quality, runId)
  }

  async switchCamera(video: HTMLVideoElement, deviceId?: string): Promise<void> {
    const runId = this.runId
    const streamId = ++this.streamId
    await this.attachCamera(video, deviceId, runId, streamId)
  }

  detect(video: HTMLVideoElement, mirror = true): LandmarkFrame | null {
    if (!this.landmarker || video.readyState < 2) return null
    const now = performance.now()
    if (now - this.lastMs < 8) return null
    this.lastMs = now
    try {
      const result = this.landmarker.detectForVideo(video, now)
      const world = pointsFromLandmarks(result.worldLandmarks?.[0])
      const image = pointsFromLandmarks(result.landmarks?.[0])
      for (let i = 0; i < world.length; i++) {
        const img = image[i]
        let visibility = Math.min(world[i].vis, img?.vis ?? world[i].vis)
        if (img && (img.x < 0.02 || img.x > 0.98 || img.y < 0.02 || img.y > 0.98)) visibility = 0
        world[i] = { ...world[i], vis: visibility }
        if (img) image[i] = { ...img, vis: visibility }
      }
      let face: MocapPoint[] | undefined
      let faceQuat: [number, number, number, number] | undefined
      let blendshapes: Record<string, number> | undefined
      if (this.face) {
        try {
          const faceResult = this.face.detectForVideo(video, now + 0.01)
          const landmarks = faceResult.faceLandmarks?.[0]
          if (landmarks?.length) {
            face = pointsFromLandmarks(landmarks)
            faceQuat = headQuatFromFaceMatrix(faceResult.facialTransformationMatrixes?.[0], mirror)
            blendshapes = {}
            for (const cat of faceResult.faceBlendshapes?.[0]?.categories ?? []) {
              if (!cat.categoryName) continue
              blendshapes[cat.categoryName] = cat.score ?? 0
            }
          }
        } catch {
          /* keep body pose if the face graph skips a frame */
        }
      }
      let hands: TrackedHand[] | undefined
      if (this.hands) {
        try {
          const handResult = this.hands.detectForVideo(video, now + 0.02)
          const imageHands = (handResult.landmarks ?? []).map((list) => pointsFromLandmarks(list))
          const worldHands = (handResult.worldLandmarks ?? []).map((list) => pointsFromLandmarks(list))
          const tracked = assignHands(
            imageHands,
            worldHands,
            handResult.handedness ?? handResult.handednesses,
            image,
          )
          if (tracked.length) hands = tracked
        } catch {
          /* keep body and face if the hand graph skips a frame */
        }
      }
      if (!world.length && !face?.length && !hands?.length) return null
      return { image, world, face, faceQuat, blendshapes, hands }
    } catch {
      return null
    }
  }

  async stop(): Promise<void> {
    ++this.runId
    ++this.streamId
    this.landmarker?.close()
    this.landmarker = null
    this.face?.close()
    this.face = null
    this.hands?.close()
    this.hands = null
    this.stopStream()
  }
}
