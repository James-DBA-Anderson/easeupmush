import * as THREE from 'three'
import type { JointPose } from './anim'
import { expandSpecRecipes } from './recipes'
import { bindSkeleton } from './skeleton'
import type { ModelSpec } from './spec'

export const MESHBENCH_KEY = 'meshbench'

export type SavedClipMesh = {
  partId: string
  position: [number, number, number]
  quaternion: [number, number, number, number]
  scale: [number, number, number]
}

export type SavedClipKey = {
  id: string
  time: number
  joints?: JointPose[]
  meshes?: SavedClipMesh[]
}

export type SavedClip = {
  playhead: number
  selectedId: string | null
  seq: number
  keys: SavedClipKey[]
}

export type MeshbenchExtras = {
  version: 2
  spec: ModelSpec
  rest?: JointPose[]
  clip?: SavedClip
}

export function packMeshbenchExtras(args: {
  spec: ModelSpec
  rest?: JointPose[]
  clip?: SavedClip
}): MeshbenchExtras {
  const extras: MeshbenchExtras = { version: 2, spec: cloneJson(args.spec) }
  if (args.rest?.length) extras.rest = cloneJson(args.rest)
  if (args.clip?.keys.length) extras.clip = cloneJson(args.clip)
  return extras
}

function asSpec(raw: unknown): ModelSpec | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as ModelSpec & { recipes?: unknown }
  const hasParts = Array.isArray(rec.parts) && rec.parts.length > 0
  const hasRecipes = Array.isArray(rec.recipes) && rec.recipes.length > 0
  if (!hasParts && !hasRecipes) return null
  const base: ModelSpec = {
    name: typeof rec.name === 'string' && rec.name ? rec.name : 'model',
    kind: typeof rec.kind === 'string' && rec.kind ? rec.kind : 'prop',
    style: typeof rec.style === 'string' && rec.style ? rec.style : 'clay',
    density: rec.density === 'chunky' || rec.density === 'fine' ? rec.density : 'medium',
    parts: Array.isArray(rec.parts) ? rec.parts : [],
    ...(Array.isArray(rec.groups) ? { groups: rec.groups } : {}),
    ...(rec.skeleton ? { skeleton: rec.skeleton } : {}),
    ...(Array.isArray(rec.poses) ? { poses: rec.poses } : {}),
  }
  const expanded = hasRecipes ? expandSpecRecipes(base, rec.recipes) : base
  if (!expanded.parts.length) return null
  return bindSkeleton(expanded)
}

function asClip(raw: unknown): SavedClip | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const clip = raw as SavedClip
  if (!Array.isArray(clip.keys) || !clip.keys.length) return undefined
  return clip
}

function asRest(raw: unknown): JointPose[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined
  return raw as JointPose[]
}

export function unpackMeshbenchExtras(data: unknown): MeshbenchExtras | null {
  if (!data || typeof data !== 'object') return null
  const rec = data as Record<string, unknown>
  const packed = rec[MESHBENCH_KEY]
  const payload = packed && typeof packed === 'object' ? (packed as Record<string, unknown>) : rec
  const spec = asSpec(payload.spec ?? payload)
  if (!spec) return null
  return {
    version: 2,
    spec,
    rest: asRest(payload.rest),
    clip: asClip(payload.clip),
  }
}

export function specFromObject(root: THREE.Object3D): MeshbenchExtras | null {
  let found: MeshbenchExtras | null = unpackMeshbenchExtras(root.userData)
  root.traverse((child) => {
    const next = unpackMeshbenchExtras(child.userData)
    if (!next) return
    if (!found || extrasRank(next) > extrasRank(found)) found = next
  })
  return found
}

function extrasRank(payload: MeshbenchExtras): number {
  return (payload.rest?.length ? 2 : 0) + (payload.clip?.keys.length ? 1 : 0) + (payload.spec.skeleton ? 1 : 0)
}

/** Prefer the Meshbench root so we do not keep an extra GLTF wrapper. */
export function unwrapLoadedRoot(object: THREE.Object3D): THREE.Object3D {
  let best: THREE.Object3D | null = unpackMeshbenchExtras(object.userData) ? object : null
  let bestRank = best ? extrasRank(unpackMeshbenchExtras(object.userData)!) : -1
  object.traverse((child) => {
    const payload = unpackMeshbenchExtras(child.userData)
    if (!payload) return
    const rank = extrasRank(payload)
    if (!best || rank > bestRank) {
      best = child
      bestRank = rank
    }
  })
  if (best) return best
  let current = object
  for (let i = 0; i < 3; i += 1) {
    if (current.children.length !== 1 || current.userData.partId) return current
    const child = current.children[0]
    if (!child) return current
    current = child
  }
  return current
}

/** Keep only JSON-safe Meshbench fields so GLTF extras are not dropped. */
export function sanitizeExportUserData(root: THREE.Object3D): void {
  root.traverse((child) => {
    const data = child.userData
    const next: Record<string, unknown> = {}
    if (data.partId) next.partId = String(data.partId)
    if (data.partPivot) next.partPivot = true
    if (data.isGroup) next.isGroup = true
    if (data.role) next.role = data.role
    if (data.anchor) next.anchor = data.anchor
    if (data.shape) next.shape = data.shape
    if (child === root && data[MESHBENCH_KEY]) next[MESHBENCH_KEY] = data[MESHBENCH_KEY]
    if (data.partId) child.name = String(data.partId)
    child.userData = next
  })
}

export function applySpecUserData(root: THREE.Object3D, spec: ModelSpec): void {
  const parts = new Map(spec.parts.map((part) => [part.id, part]))
  const groups = new Map((spec.groups ?? []).map((group) => [group.id, group]))
  root.traverse((child) => {
    if (child.userData.skeletonOverlay) return
    const id = child.userData.partId ? String(child.userData.partId) : child.name
    const group = groups.get(id)
    if (group && !(child instanceof THREE.Mesh)) {
      child.userData.partId = group.id
      child.userData.isGroup = true
      child.name = group.label || group.id
      return
    }
    const part = parts.get(id)
    if (!part) return
    child.userData.partId = part.id
    if (part.role) child.userData.role = part.role
    if (part.anchor) child.userData.anchor = part.anchor
    if (part.shape) child.userData.shape = part.shape
    if (!(child instanceof THREE.Mesh)) {
      child.userData.partPivot = true
      child.name = part.label || part.id
      return
    }
    child.name = part.label || part.id
    const parent = child.parent
    if (parent && parent !== root) {
      parent.userData.partId = part.id
      parent.userData.partPivot = true
      if (part.role) parent.userData.role = part.role
      if (part.anchor) parent.userData.anchor = part.anchor
      if (!parent.name || parent.name === part.id) parent.name = part.label || part.id
    }
  })
}

export function stripModelExt(name: string): string {
  return name.replace(/\.(json|glb|gltf|obj)$/i, '')
}

export function suggestedSaveName(args: {
  specName?: string
  description?: string
  filename?: string
}): string {
  const specName = args.specName?.trim()
  if (specName && specName.toLowerCase() !== 'model') return stripModelExt(specName)
  const description = args.description?.trim()
  if (description) return description
  const file = stripModelExt(args.filename ?? 'model').replace(/^\d{10,}-/, '')
  return file || 'model'
}

export function toGlbFilename(name: string): string {
  const stem = stripModelExt(name.trim()) || 'model'
  const safe = stem.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'model'
  return `${safe}.glb`
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}
