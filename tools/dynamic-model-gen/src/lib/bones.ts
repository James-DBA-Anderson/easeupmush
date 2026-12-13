import * as THREE from 'three'
import { bindSkeleton, isHumanoidRole } from './skeleton'
import {
  type HumanoidRole,
  type ModelSpec,
  type SkeletonBone,
  type SkeletonLink,
} from './spec'

export type BoneEnds = {
  head: [number, number, number]
  tail: [number, number, number]
}

export type BoneEditorInfo = {
  bones: SkeletonBone[]
  links: SkeletonLink[]
  selectedBoneId: string | null
  assigned: Partial<Record<HumanoidRole, string>>
}

const _ray = new THREE.Raycaster()
const _origin = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _head = new THREE.Vector3()
const _tail = new THREE.Vector3()
const _mid = new THREE.Vector3()
const _world = new THREE.Vector3()
const _up = new THREE.Vector3(0, 1, 0)
const _from = new THREE.Vector3()
const _to = new THREE.Vector3()
const _parent = new THREE.Vector3()
const INSET = 0.012
const MIN_LEN = 0.018

export function emptyBoneInfo(): BoneEditorInfo {
  return { bones: [], links: [], selectedBoneId: null, assigned: {} }
}

export function assignedRoles(bones: SkeletonBone[]): Partial<Record<HumanoidRole, string>> {
  const assigned: Partial<Record<HumanoidRole, string>> = {}
  for (const bone of bones) {
    if (bone.role && isHumanoidRole(bone.role)) assigned[bone.role] = bone.id
  }
  return assigned
}

export function boneIdForPart(partId: string): string {
  return `bone-${partId}`
}

export function boneLength(bone: Pick<SkeletonBone, 'head' | 'tail'>): number {
  return Math.hypot(bone.head[0] - bone.tail[0], bone.head[1] - bone.tail[1], bone.head[2] - bone.tail[2])
}

/** Longest straight run through the middle of a part, stored in handle-local space. */
export function longestBoneInPart(mesh: THREE.Mesh, handle: THREE.Object3D): BoneEnds | null {
  mesh.updateMatrixWorld(true)
  handle.updateMatrixWorld(true)
  const center = worldCentroid(mesh)
  const span = worldSpan(mesh)
  const axes = candidateAxes(mesh, center)
  let best: { t0: number; t1: number; origin: THREE.Vector3; dir: THREE.Vector3 } | null = null
  let bestLen = 0
  for (const axis of axes) {
    if (axis.lengthSq() < 1e-8) continue
    axis.normalize()
    _origin.copy(center).addScaledVector(axis, -span)
    const hits = lineHits(mesh, _origin, axis, span * 2)
    const inside = insideIntervals(hits)
    const pick = longestInterval(inside)
    if (!pick) continue
    const len = pick.t1 - pick.t0
    if (len > bestLen) {
      bestLen = len
      best = { t0: pick.t0, t1: pick.t1, origin: _origin.clone(), dir: axis.clone() }
    }
  }
  if (!best) return fallbackBone(mesh, handle)
  const padded = insetInterval(best.t0, best.t1, INSET)
  _head.copy(best.origin).addScaledVector(best.dir, padded.t0)
  _tail.copy(best.origin).addScaledVector(best.dir, padded.t1)
  orientTowardParent(_head, _tail, handle)
  return toHandleLocal(handle, _head, _tail)
}

/** Keep a proposed bone inside the mesh by shortening it to the longest inside run. */
export function clipBoneToMesh(
  mesh: THREE.Mesh,
  handle: THREE.Object3D,
  headLocal: THREE.Vector3,
  tailLocal: THREE.Vector3,
): BoneEnds | null {
  mesh.updateMatrixWorld(true)
  handle.updateMatrixWorld(true)
  _head.copy(headLocal)
  handle.localToWorld(_head)
  _tail.copy(tailLocal)
  handle.localToWorld(_tail)
  _dir.subVectors(_tail, _head)
  const len = _dir.length()
  if (len < 1e-6) return longestBoneInPart(mesh, handle)
  _dir.multiplyScalar(1 / len)
  _mid.copy(_head).add(_tail).multiplyScalar(0.5)
  const span = Math.max(worldSpan(mesh), len) * 2
  _origin.copy(_mid).addScaledVector(_dir, -span)
  const hits = lineHits(mesh, _origin, _dir, span * 2)
  const inside = insideIntervals(hits)
  if (!inside.length) return longestBoneInPart(mesh, handle)
  const midT = _origin.distanceTo(_mid)
  const hold = intervalContaining(inside, midT) ?? longestInterval(inside)
  if (!hold) return longestBoneInPart(mesh, handle)
  const padded = insetInterval(hold.t0, hold.t1, INSET)
  const nextHead = _origin.clone().addScaledVector(_dir, padded.t0)
  const nextTail = _origin.clone().addScaledVector(_dir, padded.t1)
  if (_head.distanceTo(nextHead) + _tail.distanceTo(nextTail) > _head.distanceTo(nextTail) + _tail.distanceTo(nextHead)) {
    _head.copy(nextTail)
    _tail.copy(nextHead)
  } else {
    _head.copy(nextHead)
    _tail.copy(nextTail)
  }
  return toHandleLocal(handle, _head, _tail)
}

export function applyBoneRig(spec: ModelSpec): ModelSpec {
  const bones = spec.skeleton?.bones ?? []
  const links = spec.skeleton?.links ?? []
  const roleByPart = new Map<string, HumanoidRole>()
  for (const bone of bones) {
    if (bone.role && isHumanoidRole(bone.role)) roleByPart.set(bone.partId, bone.role)
  }
  const parts = spec.parts.map((part) => {
    const role = roleByPart.get(part.id)
    if (!role) return part
    return part.role === role ? part : { ...part, role }
  })
  const next = bindSkeleton({
    ...spec,
    parts,
    skeleton: {
      joints: spec.skeleton?.joints ?? [],
      bones,
      links,
    },
  })
  if (!next.skeleton) return next
  const boneById = new Map(bones.map((bone) => [bone.id, bone]))
  const parentOf = new Map(links.map((link) => [link.child, link.parent]))
  next.skeleton.joints = next.skeleton.joints.map((joint) => {
    const bone = bones.find((entry) => entry.partId === joint.id)
    if (!bone) return joint
    const parentBone = boneById.get(parentOf.get(bone.id) ?? '')
    return { ...joint, parent: parentBone?.partId ?? joint.parent }
  })
  next.skeleton.bones = bones
  next.skeleton.links = links
  return next
}

export function setBoneRole(
  bones: SkeletonBone[],
  boneId: string,
  role: HumanoidRole | null,
): SkeletonBone[] {
  return bones.map((bone) => {
    if (bone.id === boneId) {
      if (!role) {
        const { role: _drop, ...rest } = bone
        return rest
      }
      return { ...bone, role }
    }
    if (role && bone.role === role) {
      const { role: _drop, ...rest } = bone
      return rest
    }
    return bone
  })
}

export function linkBones(links: SkeletonLink[], parentId: string, childId: string): SkeletonLink[] | null {
  if (!parentId || !childId || parentId === childId) return null
  if (wouldCycle(links, parentId, childId)) return null
  const next = links.filter((link) => link.child !== childId)
  next.push({ id: `link-${parentId}-${childId}`, parent: parentId, child: childId })
  return next
}

export function unlinkBone(links: SkeletonLink[], childId: string): SkeletonLink[] {
  return links.filter((link) => link.child !== childId)
}

export function wouldCycle(links: SkeletonLink[], parentId: string, childId: string): boolean {
  const parentOf = new Map(links.map((link) => [link.child, link.parent]))
  const seen = new Set<string>()
  let cur: string | undefined = parentId
  while (cur) {
    if (cur === childId) return true
    if (seen.has(cur)) break
    seen.add(cur)
    cur = parentOf.get(cur)
  }
  return false
}

export function placeBoneVisual(
  object: THREE.Object3D,
  headWorld: THREE.Vector3,
  tailWorld: THREE.Vector3,
  radius: number,
): void {
  _from.copy(headWorld)
  _to.copy(tailWorld)
  _mid.copy(_from).add(_to).multiplyScalar(0.5)
  _dir.subVectors(_to, _from)
  const len = Math.max(MIN_LEN * 0.25, _dir.length())
  object.position.copy(_mid)
  if (_dir.lengthSq() < 1e-10) {
    object.quaternion.identity()
    object.scale.set(radius, MIN_LEN, radius)
    return
  }
  object.quaternion.setFromUnitVectors(_up, _dir.normalize())
  object.scale.set(radius, len, radius)
}

function worldCentroid(mesh: THREE.Mesh): THREE.Vector3 {
  const pos = mesh.geometry.getAttribute('position')
  const center = new THREE.Vector3()
  if (!pos || !pos.count) {
    mesh.getWorldPosition(center)
    return center
  }
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    mesh.localToWorld(v)
    center.add(v)
  }
  return center.multiplyScalar(1 / pos.count)
}

function worldSpan(mesh: THREE.Mesh): number {
  if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere()
  const radius = mesh.geometry.boundingSphere?.radius ?? 0.5
  const scale = mesh.getWorldScale(_world)
  return Math.max(0.2, radius * Math.max(scale.x, scale.y, scale.z) * 3)
}

function candidateAxes(mesh: THREE.Mesh, center: THREE.Vector3): THREE.Vector3[] {
  const points = worldPoints(mesh)
  const pca = principalAxis(points, center)
  const box = new THREE.Box3().setFromObject(mesh)
  const size = box.getSize(new THREE.Vector3())
  const axes = [pca, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]
  if (size.x >= size.y && size.x >= size.z) axes.unshift(new THREE.Vector3(1, 0, 0))
  else if (size.y >= size.x && size.y >= size.z) axes.unshift(new THREE.Vector3(0, 1, 0))
  else axes.unshift(new THREE.Vector3(0, 0, 1))
  return axes
}

function worldPoints(mesh: THREE.Mesh): THREE.Vector3[] {
  const pos = mesh.geometry.getAttribute('position')
  const points: THREE.Vector3[] = []
  if (!pos) return points
  const step = Math.max(1, Math.floor(pos.count / 400))
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i += step) {
    v.fromBufferAttribute(pos, i)
    points.push(mesh.localToWorld(v.clone()))
  }
  return points
}

function principalAxis(points: THREE.Vector3[], center: THREE.Vector3): THREE.Vector3 {
  let cxx = 0
  let cxy = 0
  let cxz = 0
  let cyy = 0
  let cyz = 0
  let czz = 0
  for (const point of points) {
    const x = point.x - center.x
    const y = point.y - center.y
    const z = point.z - center.z
    cxx += x * x
    cxy += x * y
    cxz += x * z
    cyy += y * y
    cyz += y * z
    czz += z * z
  }
  const n = Math.max(1, points.length)
  cxx /= n
  cxy /= n
  cxz /= n
  cyy /= n
  cyz /= n
  czz /= n
  let ax = 0
  let ay = 1
  let az = 0
  if (cxx >= cyy && cxx >= czz) {
    ax = 1
    ay = 0
    az = 0
  } else if (czz >= cxx && czz >= cyy) {
    ax = 0
    ay = 0
    az = 1
  }
  for (let i = 0; i < 16; i++) {
    const x = cxx * ax + cxy * ay + cxz * az
    const y = cxy * ax + cyy * ay + cyz * az
    const z = cxz * ax + cyz * ay + czz * az
    const len = Math.hypot(x, y, z) || 1
    ax = x / len
    ay = y / len
    az = z / len
  }
  return new THREE.Vector3(ax, ay, az)
}

function lineHits(mesh: THREE.Mesh, origin: THREE.Vector3, dir: THREE.Vector3, far: number): number[] {
  _ray.near = 0
  _ray.far = Math.max(0.05, far)
  _ray.ray.origin.copy(origin)
  _ray.ray.direction.copy(dir).normalize()
  const hits = _ray.intersectObject(mesh, false)
  const ts = hits.map((hit) => hit.distance).sort((a, b) => a - b)
  const out: number[] = []
  for (const t of ts) {
    if (!out.length || Math.abs(t - out[out.length - 1]) > 1e-4) out.push(t)
  }
  return out
}

function insideIntervals(hits: number[]): { t0: number; t1: number }[] {
  const segs: { t0: number; t1: number }[] = []
  for (let i = 0; i + 1 < hits.length; i += 2) segs.push({ t0: hits[i], t1: hits[i + 1] })
  return segs
}

function longestInterval(segs: { t0: number; t1: number }[]): { t0: number; t1: number } | null {
  let best: { t0: number; t1: number } | null = null
  let bestLen = 0
  for (const seg of segs) {
    const len = seg.t1 - seg.t0
    if (len > bestLen) {
      best = seg
      bestLen = len
    }
  }
  return best
}

function intervalContaining(
  segs: { t0: number; t1: number }[],
  t: number,
): { t0: number; t1: number } | null {
  for (const seg of segs) {
    if (t >= seg.t0 - 1e-5 && t <= seg.t1 + 1e-5) return seg
  }
  let best: { t0: number; t1: number } | null = null
  let bestD = Infinity
  for (const seg of segs) {
    const d = t < seg.t0 ? seg.t0 - t : t - seg.t1
    if (d < bestD) {
      best = seg
      bestD = d
    }
  }
  return best
}

function insetInterval(t0: number, t1: number, pad: number): { t0: number; t1: number } {
  const len = t1 - t0
  if (len <= MIN_LEN) return { t0, t1 }
  const inset = Math.min(pad, len * 0.18)
  if (len - inset * 2 < MIN_LEN) {
    const mid = (t0 + t1) / 2
    return { t0: mid - MIN_LEN / 2, t1: mid + MIN_LEN / 2 }
  }
  return { t0: t0 + inset, t1: t1 - inset }
}

function fallbackBone(mesh: THREE.Mesh, handle: THREE.Object3D): BoneEnds | null {
  const box = new THREE.Box3().setFromObject(mesh)
  if (box.isEmpty()) return null
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  _dir.set(0, 1, 0)
  if (size.x >= size.y && size.x >= size.z) _dir.set(1, 0, 0)
  else if (size.z >= size.x && size.z >= size.y) _dir.set(0, 0, 1)
  const half = Math.max(MIN_LEN / 2, Math.max(size.x, size.y, size.z) * 0.42)
  _head.copy(center).addScaledVector(_dir, half)
  _tail.copy(center).addScaledVector(_dir, -half)
  orientTowardParent(_head, _tail, handle)
  return toHandleLocal(handle, _head, _tail)
}

function orientTowardParent(head: THREE.Vector3, tail: THREE.Vector3, handle: THREE.Object3D): void {
  const parent = handle.parent
  if (parent) {
    parent.getWorldPosition(_parent)
    if (head.distanceTo(_parent) > tail.distanceTo(_parent)) {
      _world.copy(head)
      head.copy(tail)
      tail.copy(_world)
    }
    return
  }
  if (head.y < tail.y) {
    _world.copy(head)
    head.copy(tail)
    tail.copy(_world)
  }
}

function toHandleLocal(handle: THREE.Object3D, head: THREE.Vector3, tail: THREE.Vector3): BoneEnds {
  const localHead = handle.worldToLocal(head.clone())
  const localTail = handle.worldToLocal(tail.clone())
  return {
    head: [localHead.x, localHead.y, localHead.z],
    tail: [localTail.x, localTail.y, localTail.z],
  }
}

