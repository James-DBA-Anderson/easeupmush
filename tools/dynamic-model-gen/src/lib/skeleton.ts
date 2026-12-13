import * as THREE from 'three'
import {
  HUMANOID_ROLES,
  type HumanoidRole,
  type JointLimits,
  type ModelPart,
  type ModelSkeleton,
  type ModelSpec,
  type SkeletonJoint,
} from './spec'

export const REQUIRED_HUMANOID_ROLES: HumanoidRole[] = [
  'hips',
  'spine',
  'head',
  'upperArm-l',
  'upperArm-r',
  'lowerArm-l',
  'lowerArm-r',
  'upperLeg-l',
  'upperLeg-r',
  'lowerLeg-l',
  'lowerLeg-r',
]

const ROLE_BY_ID: Record<string, HumanoidRole> = {
  hips: 'hips',
  pelvis: 'hips',
  body: 'spine',
  spine: 'spine',
  chest: 'spine',
  torso: 'spine',
  neck: 'neck',
  head: 'head',
  'upperArm-l': 'upperArm-l',
  'upper-arm-l': 'upperArm-l',
  'arm-l-upper': 'upperArm-l',
  'upperArm-r': 'upperArm-r',
  'upper-arm-r': 'upperArm-r',
  'arm-r-upper': 'upperArm-r',
  'lowerArm-l': 'lowerArm-l',
  'lower-arm-l': 'lowerArm-l',
  'arm-l-lower': 'lowerArm-l',
  'lowerArm-r': 'lowerArm-r',
  'lower-arm-r': 'lowerArm-r',
  'arm-r-lower': 'lowerArm-r',
  'wrist-l': 'wrist-l',
  'wrist-r': 'wrist-r',
  'hand-l': 'hand-l',
  'hand-r': 'hand-r',
  'upperLeg-l': 'upperLeg-l',
  'upper-leg-l': 'upperLeg-l',
  'leg-l-upper': 'upperLeg-l',
  'thigh-l': 'upperLeg-l',
  'upperLeg-r': 'upperLeg-r',
  'upper-leg-r': 'upperLeg-r',
  'leg-r-upper': 'upperLeg-r',
  'thigh-r': 'upperLeg-r',
  'lowerLeg-l': 'lowerLeg-l',
  'lower-leg-l': 'lowerLeg-l',
  'leg-l-lower': 'lowerLeg-l',
  'shin-l': 'lowerLeg-l',
  'lowerLeg-r': 'lowerLeg-r',
  'lower-leg-r': 'lowerLeg-r',
  'leg-r-lower': 'lowerLeg-r',
  'shin-r': 'lowerLeg-r',
  'foot-l': 'foot-l',
  'foot-r': 'foot-r',
}

const ROLE_SET = new Set<string>(HUMANOID_ROLES)

export function isHumanoidRole(value: unknown): value is HumanoidRole {
  return typeof value === 'string' && ROLE_SET.has(value)
}

export function inferRole(part: Pick<ModelPart, 'id' | 'role'>): HumanoidRole | undefined {
  if (part.role && isHumanoidRole(part.role)) return part.role
  return ROLE_BY_ID[part.id] ?? ROLE_BY_ID[part.id.toLowerCase()]
}

export function restAxis(role: HumanoidRole): THREE.Vector3 {
  if (role === 'spine' || role === 'neck' || role === 'head' || role === 'hips') return new THREE.Vector3(0, 1, 0)
  return new THREE.Vector3(0, -1, 0)
}

const axis = (min: number, max: number) => ({ min, max })

/** Human-ish rotation caps in degrees, relative to rest. */
export function defaultJointLimits(role: HumanoidRole): JointLimits {
  switch (role) {
    case 'hips':
      return { x: axis(-40, 40), y: axis(-80, 80), z: axis(-30, 30) }
    case 'spine':
      return { x: axis(-35, 40), y: axis(-45, 45), z: axis(-30, 30) }
    case 'neck':
      return { x: axis(-40, 40), y: axis(-60, 60), z: axis(-35, 35) }
    case 'head':
      return { x: axis(-50, 50), y: axis(-70, 70), z: axis(-40, 40) }
    case 'upperArm-l':
    case 'upperArm-r':
      return { x: axis(-90, 90), y: axis(-80, 90), z: axis(-90, 90) }
    case 'lowerArm-l':
    case 'lowerArm-r':
      return { x: axis(0, 145), y: axis(-20, 20), z: axis(-20, 20) }
    case 'wrist-l':
    case 'wrist-r':
      return { x: axis(-70, 70), y: axis(-30, 30), z: axis(-45, 45) }
    case 'hand-l':
    case 'hand-r':
      return { x: axis(-70, 70), y: axis(-30, 30), z: axis(-40, 40) }
    case 'upperLeg-l':
    case 'upperLeg-r':
      return { x: axis(-30, 110), y: axis(-40, 40), z: axis(-35, 35) }
    case 'lowerLeg-l':
    case 'lowerLeg-r':
      return { x: axis(-145, 0), y: axis(-15, 15), z: axis(-10, 10) }
    case 'foot-l':
    case 'foot-r':
      return { x: axis(-40, 40), y: axis(-25, 25), z: axis(-20, 20) }
    default:
      return { x: axis(-180, 180), y: axis(-180, 180), z: axis(-180, 180) }
  }
}

export function jointLimitsOf(joint: Pick<SkeletonJoint, 'role' | 'limits'>): JointLimits {
  return joint.limits ?? defaultJointLimits(joint.role)
}

const _restE = new THREE.Euler()
const _restQ = new THREE.Quaternion()
const _liveQ = new THREE.Quaternion()
const _invRest = new THREE.Quaternion()
const _deltaQ = new THREE.Quaternion()
const _deltaE = new THREE.Euler()
const _previewE = new THREE.Euler()

/** Clamp a live local quaternion to per-axis caps relative to rest. */
export function clampJointQuaternion(
  live: THREE.Quaternion,
  restRotation: [number, number, number],
  limits: JointLimits,
  out: THREE.Quaternion = live,
): THREE.Quaternion {
  _liveQ.copy(live)
  _restE.set(restRotation[0], restRotation[1], restRotation[2], 'XYZ')
  _restQ.setFromEuler(_restE)
  _invRest.copy(_restQ).invert()
  _deltaQ.copy(_invRest).multiply(_liveQ)
  _deltaE.setFromQuaternion(_deltaQ, 'XYZ')
  const x = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(_deltaE.x), limits.x.min, limits.x.max)
  const y = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(_deltaE.y), limits.y.min, limits.y.max)
  const z = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(_deltaE.z), limits.z.min, limits.z.max)
  _deltaE.set(
    THREE.MathUtils.degToRad(x),
    THREE.MathUtils.degToRad(y),
    THREE.MathUtils.degToRad(z),
    'XYZ',
  )
  _deltaQ.setFromEuler(_deltaE)
  return out.copy(_restQ).multiply(_deltaQ)
}

/** Rest pose plus a single-axis offset, used to preview a rotation cap. */
export function quatFromRestAxis(
  restRotation: [number, number, number],
  axisName: 'x' | 'y' | 'z',
  degrees: number,
): THREE.Quaternion {
  _restE.set(restRotation[0], restRotation[1], restRotation[2], 'XYZ')
  _restQ.setFromEuler(_restE)
  _previewE.set(0, 0, 0, 'XYZ')
  const rad = THREE.MathUtils.degToRad(degrees)
  if (axisName === 'x') _previewE.x = rad
  else if (axisName === 'y') _previewE.y = rad
  else _previewE.z = rad
  _deltaQ.setFromEuler(_previewE)
  return new THREE.Quaternion().copy(_restQ).multiply(_deltaQ)
}

export function roleParts(spec: ModelSpec): Map<HumanoidRole, ModelPart> {
  const found = new Map<HumanoidRole, ModelPart>()
  for (const part of spec.parts) {
    const role = inferRole(part)
    if (!role || found.has(role)) continue
    found.set(role, part)
  }
  return found
}

export function hasHumanoidSkeleton(spec: ModelSpec | null | undefined): boolean {
  if (!spec) return false
  if (spec.skeleton && requiredJointsPresent(spec.skeleton, spec)) return true
  const found = roleParts(spec)
  return REQUIRED_HUMANOID_ROLES.every((role) => found.has(role))
}

function requiredJointsPresent(skeleton: ModelSkeleton, spec: ModelSpec): boolean {
  const ids = new Set(spec.parts.map((part) => part.id))
  const roles = new Set(skeleton.joints.map((joint) => joint.role))
  return REQUIRED_HUMANOID_ROLES.every(
    (role) => roles.has(role) && skeleton.joints.some((joint) => joint.role === role && ids.has(joint.id)),
  )
}

export function skeletonFromSpec(spec: ModelSpec): ModelSkeleton | null {
  const found = roleParts(spec)
  if (!REQUIRED_HUMANOID_ROLES.every((role) => found.has(role))) return null
  const joints: SkeletonJoint[] = []
  for (const role of HUMANOID_ROLES) {
    const part = found.get(role)
    if (!part) continue
    const parentPart = part.parent ? spec.parts.find((entry) => entry.id === part.parent) : undefined
    const parentRole = parentPart ? inferRole(parentPart) : undefined
    joints.push({
      id: part.id,
      role,
      parent: parentRole ? parentPart?.id : undefined,
      restPosition: [...part.position],
      restRotation: [...part.rotation],
    })
  }
  return { joints }
}

export function bindSkeleton(spec: ModelSpec): ModelSpec {
  const tagged: ModelPart[] = spec.parts.map((part) => {
    const role = inferRole(part)
    return role && part.role !== role ? { ...part, role } : part
  })
  const skeleton = skeletonFromSpec({ ...spec, parts: tagged })
  const bones = spec.skeleton?.bones
  const links = spec.skeleton?.links
  const keepExtras = (skel: ModelSkeleton): ModelSkeleton => ({
    ...skel,
    ...(bones?.length ? { bones } : {}),
    ...(links?.length ? { links } : {}),
  })
  if (!skeleton) {
    if (bones?.length || links?.length) {
      return {
        ...spec,
        parts: tagged,
        skeleton: keepExtras({ joints: spec.skeleton?.joints ?? [] }),
      }
    }
    if (!spec.skeleton) return spec
    const { skeleton: _drop, ...rest } = spec
    return rest
  }
  const priorById = new Map((spec.skeleton?.joints ?? []).map((joint) => [joint.id, joint]))
  const priorByRole = new Map((spec.skeleton?.joints ?? []).map((joint) => [joint.role, joint]))
  skeleton.joints = skeleton.joints.map((joint) => {
    const prior = priorById.get(joint.id) ?? priorByRole.get(joint.role)
    return {
      ...joint,
      parent: prior?.parent ?? joint.parent,
      restPosition: prior?.restPosition ?? joint.restPosition,
      restRotation: prior?.restRotation ?? joint.restRotation,
      limits: prior?.limits ?? defaultJointLimits(joint.role),
    }
  })
  return { ...spec, parts: tagged, skeleton: keepExtras(skeleton) }
}

export type RigJoint = {
  id: string
  role: HumanoidRole
  parent?: string
  length: number
}

export type RigBind = {
  joints: RigJoint[]
  byRole: Map<HumanoidRole, RigJoint>
}

export function rigFromSkeleton(skeleton: ModelSkeleton): RigBind {
  const byId = new Map(skeleton.joints.map((joint) => [joint.id, joint]))
  const joints: RigJoint[] = skeleton.joints.map((joint) => {
    const child = skeleton.joints.find((other) => other.parent === joint.id)
    const length = child
      ? Math.hypot(child.restPosition[0], child.restPosition[1], child.restPosition[2])
      : Math.max(0.08, 0.16)
    return { id: joint.id, role: joint.role, parent: joint.parent, length }
  })
  const byRole = new Map<HumanoidRole, RigJoint>()
  for (const joint of joints) byRole.set(joint.role, joint)
  void byId
  return { joints, byRole }
}

export function collectRolePivots(root: THREE.Object3D): Map<HumanoidRole, THREE.Object3D> {
  const found = new Map<HumanoidRole, THREE.Object3D>()
  root.traverse((child) => {
    if (!child.userData.partPivot && !child.userData.isGroup) return
    const role = child.userData.role
    if (!isHumanoidRole(role) || found.has(role)) return
    found.set(role, child)
  })
  return found
}

export function sceneHasHumanoid(root: THREE.Object3D): boolean {
  const found = collectRolePivots(root)
  return REQUIRED_HUMANOID_ROLES.every((role) => found.has(role))
}

const _from = new THREE.Vector3()
const _to = new THREE.Vector3()
const _pole = new THREE.Vector3()
const _normal = new THREE.Vector3()
const _bend = new THREE.Vector3()
const _upperDir = new THREE.Vector3()
const _lowerDir = new THREE.Vector3()
const _parentQ = new THREE.Quaternion()
const _invParent = new THREE.Quaternion()
const _upperQ = new THREE.Quaternion()
const _lowerQ = new THREE.Quaternion()
const _rest = new THREE.Vector3()

export function quatAim(restDir: THREE.Vector3, targetDir: THREE.Vector3): THREE.Quaternion {
  _from.copy(restDir).normalize()
  _to.copy(targetDir)
  if (_to.lengthSq() < 1e-10) return new THREE.Quaternion()
  _to.normalize()
  return new THREE.Quaternion().setFromUnitVectors(_from, _to)
}

/** Analytic two-bone IK. Bones rest along `restDir` (typically 0,-1,0). Returns local quaternions. */
export function twoBoneIk(
  rootWorld: THREE.Vector3,
  targetWorld: THREE.Vector3,
  poleWorld: THREE.Vector3,
  length1: number,
  length2: number,
  parentWorldQuat: THREE.Quaternion,
  restDir: THREE.Vector3,
): { upper: THREE.Quaternion; lower: THREE.Quaternion } {
  const l1 = Math.max(0.04, length1)
  const l2 = Math.max(0.04, length2)
  _to.copy(targetWorld).sub(rootWorld)
  let dist = _to.length()
  const maxReach = l1 + l2 - 0.002
  const minReach = Math.abs(l1 - l2) + 0.002
  if (dist < 1e-5) dist = minReach
  const clamped = Math.min(maxReach, Math.max(minReach, dist))
  _to.multiplyScalar(clamped / dist)

  _pole.copy(poleWorld).sub(rootWorld)
  _normal.copy(_to).cross(_pole)
  if (_normal.lengthSq() < 1e-8) {
    _normal.set(0, 0, 1).cross(_to)
    if (_normal.lengthSq() < 1e-8) _normal.set(1, 0, 0).cross(_to)
  }
  _normal.normalize()
  _bend.copy(_normal).cross(_to).normalize()

  const cosA = THREE.MathUtils.clamp((l1 * l1 + clamped * clamped - l2 * l2) / (2 * l1 * clamped), -1, 1)
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA))
  _upperDir.copy(_to).normalize().multiplyScalar(cosA * l1)
  _upperDir.addScaledVector(_bend, sinA * l1)

  _lowerDir.copy(_to).sub(_upperDir)
  if (_lowerDir.lengthSq() < 1e-10) _lowerDir.copy(restDir).multiplyScalar(l2)

  _parentQ.copy(parentWorldQuat)
  _invParent.copy(_parentQ).invert()
  _rest.copy(restDir)

  const upperLocal = _upperDir.clone().normalize().applyQuaternion(_invParent)
  _upperQ.copy(quatAim(_rest, upperLocal))

  const upperWorld = _parentQ.clone().multiply(_upperQ)
  const lowerLocal = _lowerDir.clone().normalize().applyQuaternion(upperWorld.clone().invert())
  _lowerQ.copy(quatAim(_rest, lowerLocal))

  return { upper: _upperQ.clone(), lower: _lowerQ.clone() }
}

export function createSkeletonOverlay(): THREE.Group {
  const group = new THREE.Group()
  group.name = 'skeleton-overlay'
  group.userData.skeletonOverlay = true
  const joints = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 10, 8),
    new THREE.MeshBasicMaterial({
      color: 0x7ad7ff,
      transparent: true,
      opacity: 0.85,
      depthTest: true,
      depthWrite: false,
    }),
    HUMANOID_ROLES.length,
  )
  joints.frustumCulled = false
  joints.renderOrder = 0
  joints.count = 0
  joints.raycast = () => undefined
  group.add(joints)
  const lines = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({
      color: 0xffb454,
      transparent: true,
      opacity: 0.85,
      depthTest: true,
      depthWrite: false,
    }),
  )
  lines.frustumCulled = false
  lines.renderOrder = 0
  lines.raycast = () => undefined
  group.add(lines)
  return group
}

const _dummy = new THREE.Object3D()

export function updateSkeletonOverlay(overlay: THREE.Object3D, root: THREE.Object3D): void {
  const jointsMesh = overlay.children.find((child) => child instanceof THREE.InstancedMesh) as
    | THREE.InstancedMesh
    | undefined
  const lines = overlay.children.find((child) => child instanceof THREE.LineSegments) as
    | THREE.LineSegments
    | undefined
  if (!jointsMesh || !lines) return
  const pivots = collectRolePivots(root)
  const world = new Map<HumanoidRole, THREE.Vector3>()
  pivots.forEach((object, role) => {
    world.set(role, object.getWorldPosition(new THREE.Vector3()))
  })
  const roles = [...world.keys()]
  jointsMesh.count = roles.length
  const scale = 0.045
  roles.forEach((role, index) => {
    const pos = world.get(role)
    if (!pos) return
    _dummy.position.copy(pos)
    _dummy.scale.setScalar(scale)
    _dummy.rotation.set(0, 0, 0)
    _dummy.updateMatrix()
    jointsMesh.setMatrixAt(index, _dummy.matrix)
  })
  jointsMesh.instanceMatrix.needsUpdate = true
  jointsMesh.computeBoundingSphere()

  const points: number[] = []
  for (const joint of pivots.values()) {
    const parent = joint.parent
    if (!parent || parent === root) continue
    if (!isHumanoidRole(parent.userData.role) && !parent.userData.partPivot) continue
    if (!isHumanoidRole(parent.userData.role)) continue
    const a = parent.getWorldPosition(new THREE.Vector3())
    const b = joint.getWorldPosition(new THREE.Vector3())
    points.push(a.x, a.y, a.z, b.x, b.y, b.z)
  }
  lines.geometry.dispose()
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  lines.geometry = geo
  overlay.visible = roles.length > 0
}

export type FootGroundMode = 'plant' | 'clamp' | false

export interface FootGroundAnchor {
  role: 'foot-l' | 'foot-r'
  x: number
  z: number
}

const _footBoxL = new THREE.Box3()
const _footBoxR = new THREE.Box3()
const _rootBox = new THREE.Box3()

/**
 * Computes a world-space hips translation delta that keeps the character's lowest
 * foot resting on y = 0 ('plant') or prevents floor clipping ('clamp'), plus
 * gentle stance-foot anti-skate damping on XZ when planted.
 */
export function computeFootGroundDelta(
  root: THREE.Object3D,
  mode: Exclude<FootGroundMode, false>,
  anchor: FootGroundAnchor | null,
  antiSkate = true,
): { delta: THREE.Vector3; nextAnchor: FootGroundAnchor | null } {
  const pivots = collectRolePivots(root)
  const leftFoot = pivots.get('foot-l') ?? pivots.get('lowerLeg-l')
  const rightFoot = pivots.get('foot-r') ?? pivots.get('lowerLeg-r')

  _footBoxL.makeEmpty()
  _footBoxR.makeEmpty()
  if (leftFoot) _footBoxL.setFromObject(leftFoot)
  if (rightFoot) _footBoxR.setFromObject(rightFoot)

  const hasL = !_footBoxL.isEmpty()
  const hasR = !_footBoxR.isEmpty()
  if (!hasL && !hasR) {
    _rootBox.setFromObject(root)
    const dy = !_rootBox.isEmpty() && _rootBox.min.y < 0 ? -_rootBox.min.y : 0
    return { delta: new THREE.Vector3(0, dy, 0), nextAnchor: null }
  }

  let stanceRole: 'foot-l' | 'foot-r'
  let stanceBox: THREE.Box3
  let minY: number
  if (hasL && hasR) {
    if (_footBoxL.min.y <= _footBoxR.min.y) {
      stanceRole = 'foot-l'
      stanceBox = _footBoxL
      minY = _footBoxL.min.y
    } else {
      stanceRole = 'foot-r'
      stanceBox = _footBoxR
      minY = _footBoxR.min.y
    }
  } else if (hasL) {
    stanceRole = 'foot-l'
    stanceBox = _footBoxL
    minY = _footBoxL.min.y
  } else {
    stanceRole = 'foot-r'
    stanceBox = _footBoxR
    minY = _footBoxR.min.y
  }

  let deltaY = 0
  if (mode === 'clamp') {
    deltaY = minY < 0 ? -minY : 0
  } else {
    if (minY < 0) deltaY = -minY
    else if (minY <= 0.14) deltaY = -minY
    else deltaY = -0.14
  }

  let deltaX = 0
  let deltaZ = 0
  let nextAnchor: FootGroundAnchor | null = anchor
  if (mode === 'plant' && antiSkate && minY <= 0.035) {
    const cx = (stanceBox.min.x + stanceBox.max.x) * 0.5
    const cz = (stanceBox.min.z + stanceBox.max.z) * 0.5
    if (anchor && anchor.role === stanceRole) {
      const dx = anchor.x - cx
      const dz = anchor.z - cz
      const dist = Math.hypot(dx, dz)
      if (dist < 0.032) {
        deltaX = dx * 0.62
        deltaZ = dz * 0.62
        nextAnchor = {
          role: stanceRole,
          x: anchor.x + (cx + deltaX - anchor.x) * 0.15,
          z: anchor.z + (cz + deltaZ - anchor.z) * 0.15,
        }
      } else {
        nextAnchor = { role: stanceRole, x: cx, z: cz }
      }
    } else {
      nextAnchor = { role: stanceRole, x: cx, z: cz }
    }
  } else if (minY > 0.05) {
    nextAnchor = null
  }

  return { delta: new THREE.Vector3(deltaX, deltaY, deltaZ), nextAnchor }
}
