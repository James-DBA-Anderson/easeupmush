import * as CANNON from 'cannon-es'
import * as THREE from 'three'
import { partHandle } from './buildMesh'
import type { ModelSkeleton, SkeletonBone, SkeletonJoint } from './spec'

export type RagdollConfig = {
  includeSubParts: boolean
  selectedId: string | null
  skeleton?: ModelSkeleton | null
}

/** Filters parent/ancestor contacts without adding solver equations. */
class SkipCollision extends CANNON.Constraint {
  constructor(a: CANNON.Body, b: CANNON.Body) {
    super(a, b, { collideConnected: false, wakeUpBodies: false })
  }

  update(): void {}
}

type RagdollUnit = {
  handle: THREE.Object3D
  body: CANNON.Body
  partIds: Set<string>
  depth: number
  worldScale: THREE.Vector3
}

type SkeletonNode = {
  handle: THREE.Object3D
  parentHandle: THREE.Object3D | null
  bone?: SkeletonBone
  parentBone?: SkeletonBone
  joint?: SkeletonJoint
}

const GROUP_DYNAMIC = 1
const GROUP_STATIC = 2
const GROUP_GROUND = 4
const COLLIDE_ALL = GROUP_DYNAMIC | GROUP_STATIC | GROUP_GROUND
/** Keep this much of a socket open so jointed meshes can overlap and hide the seam. */
const JOINT_CLEAR_MIN = 0.032
const JOINT_CLEAR_MAX = 0.15
const SURFACE_SKIN = 0.94

const _pos = new THREE.Vector3()
const _quat = new THREE.Quaternion()
const _invQuat = new THREE.Quaternion()
const _scale = new THREE.Vector3()
const _one = new THREE.Vector3(1, 1, 1)
const _world = new THREE.Matrix4()
const _local = new THREE.Matrix4()
const _inv = new THREE.Matrix4()
const _box = new THREE.Box3()
const _size = new THREE.Vector3()
const _center = new THREE.Vector3()
const _hit = new THREE.Vector3()
const _offset = new THREE.Vector3()
const _corner = new THREE.Vector3()
const _worldPt = new THREE.Vector3()

function partIdOf(object: THREE.Object3D): string | null {
  const id = object.userData.partId
  return id ? String(id) : null
}

function depthOf(object: THREE.Object3D, root: THREE.Object3D): number {
  let depth = 0
  let cur: THREE.Object3D | null = object
  while (cur && cur !== root) {
    depth += 1
    cur = cur.parent
  }
  return depth
}

export function listPartHandles(root: THREE.Object3D, includeGroups = false): THREE.Object3D[] {
  const handles: THREE.Object3D[] = []
  const seen = new Set<THREE.Object3D>()
  root.traverse((child) => {
    if (child === root) return
    let handle: THREE.Object3D | null = null
    if (includeGroups && child.userData.isGroup && child.userData.partId) handle = child
    else if (child.userData.partPivot && child.userData.partId) handle = child
    else if (child instanceof THREE.Mesh && child.userData.partId) handle = partHandle(child)
    if (!handle || seen.has(handle) || (!includeGroups && handle.userData.isGroup)) return
    seen.add(handle)
    handles.push(handle)
  })
  return handles
}

function meshesOwnedBy(handle: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = []
  handle.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || child.userData.knife || child.userData.skeletonOverlay) return
    if (partHandle(child) === handle || child === handle) meshes.push(child)
  })
  return meshes
}

function meshesUnder(handle: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = []
  handle.traverse((child) => {
    if (child instanceof THREE.Mesh && !child.userData.knife && !child.userData.skeletonOverlay) meshes.push(child)
  })
  return meshes
}

function meshesForSkeletonUnit(
  handle: THREE.Object3D,
  skeletonHandles: Set<THREE.Object3D>,
): { meshes: THREE.Mesh[]; partIds: Set<string> } {
  const meshes: THREE.Mesh[] = []
  const partIds = new Set<string>()
  const walk = (node: THREE.Object3D) => {
    if (node !== handle && skeletonHandles.has(node)) return
    if (node.userData.skeletonOverlay || node.userData.knife) return
    const id = partIdOf(node)
    if (id) partIds.add(id)
    if (node instanceof THREE.Mesh) meshes.push(node)
    for (const child of node.children) walk(child)
  }
  walk(handle)
  return { meshes, partIds }
}

function isDescendant(ancestor: THREE.Object3D, node: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = node
  while (cur) {
    if (cur === ancestor) return true
    cur = cur.parent
  }
  return false
}

function worldPose(object: THREE.Object3D): { pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 } {
  object.updateMatrixWorld(true)
  object.matrixWorld.decompose(_pos, _quat, _scale)
  return {
    pos: _pos.clone(),
    quat: _quat.clone(),
    scale: _scale.clone(),
  }
}

function expandLocalBox(mesh: THREE.Mesh, bodyPos: THREE.Vector3, bodyQuat: THREE.Quaternion, into: THREE.Box3): void {
  mesh.updateMatrixWorld(true)
  mesh.geometry.computeBoundingBox()
  const geoBox = mesh.geometry.boundingBox
  if (!geoBox || geoBox.isEmpty()) return
  _world.compose(bodyPos, bodyQuat, _one)
  _inv.copy(_world).invert()
  const min = geoBox.min
  const max = geoBox.max
  for (let i = 0; i < 8; i++) {
    _corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z)
    _corner.applyMatrix4(mesh.matrixWorld).applyMatrix4(_inv)
    into.expandByPoint(_corner)
  }
}

function worldToBodyLocal(
  world: THREE.Vector3,
  bodyPos: THREE.Vector3,
  bodyQuat: THREE.Quaternion,
  out: THREE.Vector3,
): THREE.Vector3 {
  return out.copy(world).sub(bodyPos).applyQuaternion(_invQuat.copy(bodyQuat).invert())
}

function isPartNode(object: THREE.Object3D | null, modelRoot: THREE.Object3D): boolean {
  if (!object || object === modelRoot) return false
  return Boolean(object.userData.partId || object.userData.partPivot || object.userData.isGroup)
}

function closestBoneJoint(
  parentBone: SkeletonBone,
  parentHandle: THREE.Object3D,
  childBone: SkeletonBone,
  childHandle: THREE.Object3D,
): THREE.Vector3 {
  parentHandle.updateMatrixWorld(true)
  childHandle.updateMatrixWorld(true)
  const pHead = parentHandle.localToWorld(new THREE.Vector3(...parentBone.head))
  const pTail = parentHandle.localToWorld(new THREE.Vector3(...parentBone.tail))
  const cHead = childHandle.localToWorld(new THREE.Vector3(...childBone.head))
  const cTail = childHandle.localToWorld(new THREE.Vector3(...childBone.tail))
  let bestA = pHead
  let bestB = cHead
  let best = Infinity
  for (const a of [pHead, pTail]) {
    for (const b of [cHead, cTail]) {
      const d = a.distanceToSquared(b)
      if (d < best) {
        best = d
        bestA = a
        bestB = b
      }
    }
  }
  return bestA.clone().add(bestB).multiplyScalar(0.5)
}

function jointWorldPosition(
  parentHandle: THREE.Object3D,
  childHandle: THREE.Object3D,
  skeletonNodes: Map<THREE.Object3D, SkeletonNode>,
): THREE.Vector3 {
  const childNode = skeletonNodes.get(childHandle)
  if (
    childNode &&
    !childNode.joint &&
    childNode.bone &&
    childNode.parentBone &&
    childNode.parentHandle === parentHandle
  ) {
    return closestBoneJoint(childNode.parentBone, parentHandle, childNode.bone, childHandle)
  }
  childHandle.updateMatrixWorld(true)
  return childHandle.getWorldPosition(new THREE.Vector3())
}

/** Socket points in the physics body's local frame: parent attach + child skeleton joints. */
function jointLocalsFor(
  handle: THREE.Object3D,
  bodyPos: THREE.Vector3,
  bodyQuat: THREE.Quaternion,
  modelRoot: THREE.Object3D,
  skeletonNodes: Map<THREE.Object3D, SkeletonNode>,
  includeChildren: boolean,
): THREE.Vector3[] {
  const points: THREE.Vector3[] = []
  if (skeletonNodes.size > 0) {
    const node = skeletonNodes.get(handle)
    if (node) {
      if (node.parentHandle) {
        const pt = jointWorldPosition(node.parentHandle, handle, skeletonNodes)
        points.push(worldToBodyLocal(pt, bodyPos, bodyQuat, new THREE.Vector3()))
      }
      if (includeChildren) {
        for (const [childHandle, childNode] of skeletonNodes) {
          if (childNode.parentHandle !== handle) continue
          const pt = jointWorldPosition(handle, childHandle, skeletonNodes)
          points.push(worldToBodyLocal(pt, bodyPos, bodyQuat, new THREE.Vector3()))
        }
      }
      return points
    }
  }
  handle.updateMatrixWorld(true)
  handle.getWorldPosition(_worldPt)
  if (isPartNode(handle.parent, modelRoot)) {
    points.push(worldToBodyLocal(_worldPt, bodyPos, bodyQuat, new THREE.Vector3()))
  }
  return points
}

/** Pull an AABB off joint sockets so overlapping seam meshes are not solid. */
function carveJointsFromBox(box: THREE.Box3, joints: THREE.Vector3[], radius: number): void {
  if (box.isEmpty() || radius <= 0) return
  box.getCenter(_center)
  box.getSize(_size)
  const inner = Math.min(_size.x, _size.y, _size.z)
  for (const joint of joints) {
    if (joint.distanceTo(_center) < inner * 0.22) continue
    const dx = Math.abs(joint.x - _center.x)
    const dy = Math.abs(joint.y - _center.y)
    const dz = Math.abs(joint.z - _center.z)
    if (dy >= dx && dy >= dz) {
      if (joint.y >= _center.y) box.max.y = Math.min(box.max.y, joint.y - radius)
      else box.min.y = Math.max(box.min.y, joint.y + radius)
    } else if (dx >= dz) {
      if (joint.x >= _center.x) box.max.x = Math.min(box.max.x, joint.x - radius)
      else box.min.x = Math.max(box.min.x, joint.x + radius)
    } else if (joint.z >= _center.z) box.max.z = Math.min(box.max.z, joint.z - radius)
    else box.min.z = Math.max(box.min.z, joint.z + radius)
  }
  const minSize = 0.024
  if (box.max.x - box.min.x < minSize) {
    const mid = (box.max.x + box.min.x) * 0.5
    box.min.x = mid - minSize * 0.5
    box.max.x = mid + minSize * 0.5
  }
  if (box.max.y - box.min.y < minSize) {
    const mid = (box.max.y + box.min.y) * 0.5
    box.min.y = mid - minSize * 0.5
    box.max.y = mid + minSize * 0.5
  }
  if (box.max.z - box.min.z < minSize) {
    const mid = (box.max.z + box.min.z) * 0.5
    box.min.z = mid - minSize * 0.5
    box.max.z = mid + minSize * 0.5
  }
}

function addShapes(
  body: CANNON.Body,
  handle: THREE.Object3D,
  meshes: THREE.Mesh[],
  bodyPos: THREE.Vector3,
  bodyQuat: THREE.Quaternion,
  modelRoot: THREE.Object3D,
  skeletonNodes: Map<THREE.Object3D, SkeletonNode>,
  compound: boolean,
): number {
  const joints = jointLocalsFor(handle, bodyPos, bodyQuat, modelRoot, skeletonNodes, !compound)
  let volume = 0
  for (const mesh of meshes) {
    _box.makeEmpty()
    expandLocalBox(mesh, bodyPos, bodyQuat, _box)
    if (_box.isEmpty()) continue
    const owner = partHandle(mesh)
    if (owner === handle && joints.length) {
      _box.getSize(_size)
      const clearance = THREE.MathUtils.clamp(
        Math.min(_size.x, _size.y, _size.z) * 0.28,
        JOINT_CLEAR_MIN,
        JOINT_CLEAR_MAX,
      )
      carveJointsFromBox(_box, joints, clearance)
    }
    _box.getSize(_size)
    _box.getCenter(_center)
    const hx = Math.max(_size.x * 0.5 * SURFACE_SKIN, 0.016)
    const hy = Math.max(_size.y * 0.5 * SURFACE_SKIN, 0.016)
    const hz = Math.max(_size.z * 0.5 * SURFACE_SKIN, 0.016)
    const shapeName = mesh.userData.shape as string | undefined
    const nearlySphere = Math.abs(hx - hy) < hx * 0.22 && Math.abs(hy - hz) < hy * 0.22
    const jointAtCenter = joints.some((joint) => joint.distanceTo(_center) < Math.min(hx, hy, hz) * 0.45)
    if (nearlySphere && hx < 0.35 && (shapeName === 'sphere' || jointAtCenter)) {
      const radius = Math.max(hx, hy, hz)
      body.addShape(new CANNON.Sphere(radius), new CANNON.Vec3(_center.x, _center.y, _center.z))
      volume += (4 / 3) * Math.PI * radius * radius * radius
    } else {
      body.addShape(
        new CANNON.Box(new CANNON.Vec3(hx, hy, hz)),
        new CANNON.Vec3(_center.x, _center.y, _center.z),
      )
      volume += 8 * hx * hy * hz
    }
  }
  return volume
}

function applyWorldPose(handle: THREE.Object3D, pos: CANNON.Vec3, quat: CANNON.Quaternion, worldScale: THREE.Vector3): void {
  const parent = handle.parent
  _pos.set(pos.x, pos.y, pos.z)
  _quat.set(quat.x, quat.y, quat.z, quat.w)
  _world.compose(_pos, _quat, worldScale)
  if (!parent) {
    _world.decompose(handle.position, handle.quaternion, handle.scale)
    return
  }
  parent.updateMatrixWorld(true)
  _inv.copy(parent.matrixWorld).invert()
  _local.multiplyMatrices(_inv, _world)
  _local.decompose(handle.position, handle.quaternion, handle.scale)
}

function buildSkeletonGraph(
  skeleton: ModelSkeleton | null | undefined,
  findHandle: (id: string | null) => THREE.Object3D | null,
): Map<THREE.Object3D, SkeletonNode> {
  const nodes = new Map<THREE.Object3D, SkeletonNode>()
  if (!skeleton) return nodes

  for (const joint of skeleton.joints ?? []) {
    const handle = findHandle(joint.id)
    if (!handle || nodes.has(handle)) continue
    nodes.set(handle, { handle, parentHandle: null, joint })
  }
  for (const joint of skeleton.joints ?? []) {
    if (!joint.parent) continue
    const handle = findHandle(joint.id)
    const parentHandle = findHandle(joint.parent)
    const node = handle ? nodes.get(handle) : undefined
    if (node && parentHandle && nodes.has(parentHandle) && parentHandle !== handle) {
      node.parentHandle = parentHandle
    }
  }

  const bones = skeleton.bones ?? []
  const links = skeleton.links ?? []
  const boneById = new Map(bones.map((bone) => [bone.id, bone]))
  const linkByChild = new Map(links.map((link) => [link.child, link]))
  for (const bone of bones) {
    const handle = findHandle(bone.partId)
    if (!handle) continue
    const existing = nodes.get(handle)
    if (existing) existing.bone = bone
    else nodes.set(handle, { handle, parentHandle: null, bone })
  }
  for (const bone of bones) {
    const handle = findHandle(bone.partId)
    const node = handle ? nodes.get(handle) : undefined
    if (!node) continue
    const link = linkByChild.get(bone.id)
    if (!link) continue
    const parentBone = boneById.get(link.parent)
    const parentHandle = parentBone ? findHandle(parentBone.partId) : null
    if (parentHandle && nodes.has(parentHandle) && parentHandle !== handle) {
      node.parentHandle = parentHandle
      node.parentBone = parentBone
    }
  }

  return nodes
}

function resolveSkeletonOwner(
  object: THREE.Object3D,
  nodes: Map<THREE.Object3D, SkeletonNode>,
  findHandle: (id: string | null) => THREE.Object3D | null,
  modelRoot: THREE.Object3D,
): THREE.Object3D | null {
  let cur: THREE.Object3D | null = object
  while (cur && cur !== modelRoot) {
    if (nodes.has(cur)) return cur
    const id = partIdOf(cur)
    if (id) {
      const mapped = findHandle(id)
      if (mapped && nodes.has(mapped)) return mapped
    }
    cur = cur.parent
  }
  return null
}

function skeletonSubtree(
  roots: THREE.Object3D[],
  nodes: Map<THREE.Object3D, SkeletonNode>,
): THREE.Object3D[] {
  const picked = new Set<THREE.Object3D>(roots)
  let grew = true
  while (grew) {
    grew = false
    for (const [handle, node] of nodes) {
      if (picked.has(handle)) continue
      if ((node.parentHandle && picked.has(node.parentHandle)) || isDescendantOfAny(handle, picked)) {
        picked.add(handle)
        grew = true
      }
    }
  }
  return [...picked]
}

function collectDynamicHandles(
  modelRoot: THREE.Object3D,
  findHandle: (id: string | null) => THREE.Object3D | null,
  config: RagdollConfig,
  skeletonNodes: Map<THREE.Object3D, SkeletonNode>,
): { handles: THREE.Object3D[]; compoundRoot: THREE.Object3D | null } {
  const selected = config.selectedId ? findHandle(config.selectedId) : null
  if (skeletonNodes.size > 0) {
    if (!selected) {
      if (config.includeSubParts) return { handles: [...skeletonNodes.keys()], compoundRoot: null }
      return { handles: [], compoundRoot: modelRoot }
    }
    if (skeletonNodes.has(selected)) {
      if (config.includeSubParts) return { handles: skeletonSubtree([selected], skeletonNodes), compoundRoot: null }
      return { handles: [], compoundRoot: selected }
    }
    const underSelected = [...skeletonNodes.keys()].filter((handle) => isDescendant(selected, handle))
    if (underSelected.length) {
      if (config.includeSubParts) return { handles: skeletonSubtree(underSelected, skeletonNodes), compoundRoot: null }
      return { handles: [], compoundRoot: selected }
    }
    const owner = resolveSkeletonOwner(selected, skeletonNodes, findHandle, modelRoot)
    if (owner) {
      if (config.includeSubParts) return { handles: skeletonSubtree([owner], skeletonNodes), compoundRoot: null }
      return { handles: [], compoundRoot: owner }
    }
    return { handles: [], compoundRoot: selected }
  }
  if (!selected) return { handles: [], compoundRoot: modelRoot }
  return { handles: [], compoundRoot: selected }
}

export class RagdollSim {
  private world: CANNON.World | null = null
  private units: RagdollUnit[] = []
  private byPart = new Map<string, RagdollUnit>()
  private held:
    | {
        unit: RagdollUnit
        local: CANNON.Vec3
        plane: THREE.Plane
        last: THREE.Vector3
      }
    | null = null
  private grabPoint = new THREE.Vector3()
  private grabVel = new THREE.Vector3()
  private config: RagdollConfig | null = null
  private modelRoot: THREE.Object3D
  private findHandle: (id: string | null) => THREE.Object3D | null
  private tmpVec = new CANNON.Vec3()

  constructor(modelRoot: THREE.Object3D, findHandle: (id: string | null) => THREE.Object3D | null) {
    this.modelRoot = modelRoot
    this.findHandle = findHandle
  }

  public get active(): boolean {
    return this.world !== null
  }

  public get grabbing(): boolean {
    return this.held !== null
  }

  public matches(config: RagdollConfig): boolean {
    return (
      this.active &&
      this.config?.includeSubParts === config.includeSubParts &&
      this.config?.selectedId === config.selectedId &&
      this.config?.skeleton === config.skeleton
    )
  }

  public start(config: RagdollConfig): boolean {
    this.stop()
    this.modelRoot.updateMatrixWorld(true)
    const skeletonNodes = buildSkeletonGraph(config.skeleton, this.findHandle)
    const skeletonHandles = new Set(skeletonNodes.keys())
    const { handles, compoundRoot } = collectDynamicHandles(
      this.modelRoot,
      this.findHandle,
      config,
      skeletonNodes,
    )

    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.4, 0) })
    world.broadphase = new CANNON.NaiveBroadphase()
    world.allowSleep = true
    world.defaultContactMaterial.friction = 0.45
    world.defaultContactMaterial.restitution = 0.04
    if (world.solver instanceof CANNON.GSSolver) world.solver.iterations = 18

    const ground = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      collisionFilterGroup: GROUP_GROUND,
      collisionFilterMask: GROUP_DYNAMIC,
    })
    ground.addShape(new CANNON.Box(new CANNON.Vec3(40, 0.28, 40)))
    ground.position.set(0, -0.28, 0)
    world.addBody(ground)

    const units: RagdollUnit[] = []
    const addUnit = (
      handle: THREE.Object3D,
      meshes: THREE.Mesh[],
      dynamic: boolean,
      compound: boolean,
      extraPartIds?: Set<string>,
    ) => {
      if (!meshes.length && !handle.userData.isGroup) return
      const pose = worldPose(handle)
      const body = new CANNON.Body({
        mass: dynamic ? 1 : 0,
        type: dynamic ? CANNON.Body.DYNAMIC : CANNON.Body.STATIC,
        collisionFilterGroup: dynamic ? GROUP_DYNAMIC : GROUP_STATIC,
        collisionFilterMask: dynamic ? COLLIDE_ALL : GROUP_DYNAMIC,
        linearDamping: 0.18,
        angularDamping: 0.42,
        allowSleep: false,
      })
      const volume = addShapes(
        body,
        handle,
        meshes,
        pose.pos,
        pose.quat,
        this.modelRoot,
        skeletonNodes,
        compound,
      )
      if (!body.shapes.length) {
        if (!handle.userData.isGroup) return
        body.addShape(new CANNON.Sphere(0.04))
      }
      if (dynamic) body.mass = Math.max(0.12, Math.min(9, (volume || 0.05) * 14))
      body.updateMassProperties()
      body.position.set(pose.pos.x, pose.pos.y, pose.pos.z)
      body.quaternion.set(pose.quat.x, pose.quat.y, pose.quat.z, pose.quat.w)
      world.addBody(body)
      const partIds = new Set<string>(extraPartIds)
      const id = partIdOf(handle)
      if (id) partIds.add(id)
      for (const mesh of meshes) {
        const meshId = partIdOf(mesh)
        if (meshId) partIds.add(meshId)
      }
      const unit: RagdollUnit = {
        handle,
        body,
        partIds,
        depth: depthOf(handle, this.modelRoot),
        worldScale: pose.scale,
      }
      units.push(unit)
    }

    if (compoundRoot) {
      addUnit(compoundRoot, meshesUnder(compoundRoot), true, true)
    } else {
      for (const handle of handles) {
        const owned = meshesForSkeletonUnit(handle, skeletonHandles)
        addUnit(handle, owned.meshes, true, false, owned.partIds)
      }
    }

    if (!units.length) {
      this.world = null
      return false
    }

    const simulated = new Set(units.filter((unit) => unit.body.type === CANNON.Body.DYNAMIC).map((unit) => unit.handle))
    if (skeletonNodes.size > 0) {
      for (const handle of skeletonHandles) {
        if (simulated.has(handle) || isDescendantOfAny(handle, simulated)) continue
        const owned = meshesForSkeletonUnit(handle, skeletonHandles)
        addUnit(handle, owned.meshes, false, false, owned.partIds)
      }
      const covered = new Set([...simulated, ...skeletonHandles])
      for (const handle of listPartHandles(this.modelRoot, true)) {
        if (covered.has(handle) || isDescendantOfAny(handle, covered)) continue
        addUnit(handle, meshesOwnedBy(handle), false, false)
      }
    } else {
      for (const handle of listPartHandles(this.modelRoot, true)) {
        if (simulated.has(handle) || isDescendantOfAny(handle, simulated)) continue
        addUnit(handle, meshesOwnedBy(handle), false, false)
      }
    }

    this.linkSkeletonCollisions(world, units, skeletonNodes)

    units.sort((a, b) => a.depth - b.depth)
    this.world = world
    this.units = units.filter((unit) => unit.body.type === CANNON.Body.DYNAMIC)
    this.byPart.clear()
    for (const unit of this.units) {
      for (const id of unit.partIds) this.byPart.set(id, unit)
    }
    this.config = { ...config }
    this.held = null
    return true
  }

  public stop(): void {
    this.release()
    if (this.world) {
      for (const constraint of [...this.world.constraints]) this.world.removeConstraint(constraint)
      for (const body of [...this.world.bodies]) this.world.removeBody(body)
    }
    this.world = null
    this.units = []
    this.byPart.clear()
    this.config = null
  }

  public tick(dt: number): void {
    const world = this.world
    if (!world) return
    this.applyGrab(dt)
    world.step(1 / 60, Math.min(dt, 0.05), 4)
    for (const unit of this.units) {
      applyWorldPose(unit.handle, unit.body.position, unit.body.quaternion, unit.worldScale)
    }
  }

  public canGrab(partId: string | null | undefined): boolean {
    if (!partId) return false
    return this.byPart.has(partId)
  }

  public grab(partId: string, worldPoint: THREE.Vector3, camera: THREE.Camera): boolean {
    const unit = this.byPart.get(partId)
    if (!unit || !this.world) return false
    this.release()
    const body = unit.body
    body.wakeUp()
    body.type = CANNON.Body.KINEMATIC
    body.updateMassProperties()
    body.velocity.setZero()
    body.angularVelocity.setZero()
    const local = body.pointToLocalFrame(new CANNON.Vec3(worldPoint.x, worldPoint.y, worldPoint.z), new CANNON.Vec3())
    const plane = new THREE.Plane()
    camera.getWorldDirection(_offset)
    plane.setFromNormalAndCoplanarPoint(_offset.normalize(), worldPoint)
    this.held = {
      unit,
      local,
      plane,
      last: worldPoint.clone(),
    }
    this.grabPoint.copy(worldPoint)
    this.grabVel.set(0, 0, 0)
    return true
  }

  public drag(pointer: THREE.Vector2, camera: THREE.Camera): void {
    if (!this.held) return
    const ray = new THREE.Raycaster()
    ray.setFromCamera(pointer, camera)
    if (!ray.ray.intersectPlane(this.held.plane, _hit)) return
    this.grabPoint.copy(_hit)
  }

  public release(): void {
    if (!this.held) return
    const body = this.held.unit.body
    body.type = CANNON.Body.DYNAMIC
    body.updateMassProperties()
    body.velocity.set(this.grabVel.x, this.grabVel.y, this.grabVel.z)
    body.angularVelocity.scale(0.4, body.angularVelocity)
    body.wakeUp()
    this.held = null
  }

  private applyGrab(dt: number): void {
    const grab = this.held
    if (!grab) return
    const body = grab.unit.body
    this.tmpVec.copy(grab.local)
    body.quaternion.vmult(this.tmpVec, this.tmpVec)
    const nextX = this.grabPoint.x - this.tmpVec.x
    const nextY = this.grabPoint.y - this.tmpVec.y
    const nextZ = this.grabPoint.z - this.tmpVec.z
    const invDt = dt > 1e-4 ? 1 / dt : 0
    this.grabVel.set((nextX - body.position.x) * invDt, (nextY - body.position.y) * invDt, (nextZ - body.position.z) * invDt)
    this.grabVel.clampLength(0, 14)
    body.velocity.set(this.grabVel.x, this.grabVel.y, this.grabVel.z)
    body.position.set(nextX, nextY, nextZ)
    body.wakeUp()
    grab.last.set(nextX, nextY, nextZ)
  }

  /**
   * Hinge parent/child ragdoll parts (including dynamic limbs attached to static parent parts),
   * and skip collision along the whole ancestor chain so joint sockets can overlap.
   */
  private linkSkeletonCollisions(
    world: CANNON.World,
    units: RagdollUnit[],
    skeletonNodes: Map<THREE.Object3D, SkeletonNode>,
  ): void {
    const byHandle = new Map<THREE.Object3D, RagdollUnit>()
    for (const unit of units) byHandle.set(unit.handle, unit)
    const handleSet = new Set(byHandle.keys())
    const paired = new Set<string>()
    const pairKey = (a: CANNON.Body, b: CANNON.Body) =>
      a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`

    for (const unit of units) {
      if (unit.body.type !== CANNON.Body.DYNAMIC) continue
      const parentHandle =
        (skeletonNodes.size > 0 ? skeletonNodes.get(unit.handle)?.parentHandle : null) ??
        this.ragdollParent(unit.handle, handleSet)
      if (!parentHandle) continue
      const parentUnit = byHandle.get(parentHandle)
      if (!parentUnit) continue
      const jointPos = jointWorldPosition(parentUnit.handle, unit.handle, skeletonNodes)
      const jointVec = new CANNON.Vec3(jointPos.x, jointPos.y, jointPos.z)
      const pivotA = parentUnit.body.pointToLocalFrame(jointVec, new CANNON.Vec3())
      const pivotB = unit.body.pointToLocalFrame(jointVec, new CANNON.Vec3())
      const constraint = new CANNON.PointToPointConstraint(
        parentUnit.body,
        pivotA,
        unit.body,
        pivotB,
        1e6,
      )
      constraint.collideConnected = false
      world.addConstraint(constraint)
      paired.add(pairKey(parentUnit.body, unit.body))
    }

    for (const unit of units) {
      if (unit.body.type !== CANNON.Body.DYNAMIC) continue
      const seenAncestors = new Set<THREE.Object3D>()
      let skelCur = skeletonNodes.get(unit.handle)?.parentHandle ?? null
      while (skelCur && !seenAncestors.has(skelCur)) {
        seenAncestors.add(skelCur)
        const ancestor = byHandle.get(skelCur)
        if (ancestor && ancestor !== unit) {
          const key = pairKey(unit.body, ancestor.body)
          if (!paired.has(key)) {
            world.addConstraint(new SkipCollision(ancestor.body, unit.body))
            paired.add(key)
          }
        }
        skelCur = skeletonNodes.get(skelCur)?.parentHandle ?? null
      }
      let cur: THREE.Object3D | null = unit.handle.parent
      while (cur && cur !== this.modelRoot) {
        const ancestor =
          byHandle.get(cur) ??
          (cur.userData.partId ? byHandle.get(this.findHandle(String(cur.userData.partId)) ?? cur) : undefined)
        if (ancestor && ancestor !== unit) {
          const key = pairKey(unit.body, ancestor.body)
          if (!paired.has(key)) {
            world.addConstraint(new SkipCollision(ancestor.body, unit.body))
            paired.add(key)
          }
        }
        cur = cur.parent
      }
    }
  }

  private ragdollParent(handle: THREE.Object3D, allHandles: Set<THREE.Object3D>): THREE.Object3D | null {
    let cur = handle.parent
    while (cur && cur !== this.modelRoot) {
      if (allHandles.has(cur)) return cur
      const id = partIdOf(cur)
      if (id) {
        const mapped = this.findHandle(id)
        if (mapped && allHandles.has(mapped) && mapped !== handle) return mapped
      }
      cur = cur.parent
    }
    return null
  }
}

function isDescendantOfAny(node: THREE.Object3D, ancestors: Set<THREE.Object3D>): boolean {
  let cur: THREE.Object3D | null = node.parent
  while (cur) {
    if (ancestors.has(cur)) return true
    cur = cur.parent
  }
  return false
}
