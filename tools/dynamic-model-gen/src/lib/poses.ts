import type { ModelSpec, SavedPose } from './spec'

const STORAGE_KEY = 'meshbench.saved-poses'

type PoseBook = Record<string, SavedPose[]>

export function poseFingerprint(spec: Pick<ModelSpec, 'parts'>): string {
  return spec.parts.map((part) => part.id).slice().sort().join('|')
}

function readBook(): PoseBook {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as PoseBook
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeBook(book: PoseBook): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(book))
  } catch {
    /* quota / private mode */
  }
}

export function loadStoredPoses(spec: Pick<ModelSpec, 'parts'>): SavedPose[] {
  const key = poseFingerprint(spec)
  if (!key) return []
  const stored = readBook()[key]
  return Array.isArray(stored) ? stored : []
}

export function storePoses(spec: Pick<ModelSpec, 'parts'>, poses: SavedPose[]): void {
  const key = poseFingerprint(spec)
  if (!key) return
  const book = readBook()
  if (!poses.length) delete book[key]
  else book[key] = poses
  writeBook(book)
}

export function mergePoses(specPoses: SavedPose[] | undefined, stored: SavedPose[]): SavedPose[] {
  const byId = new Map<string, SavedPose>()
  const byName = new Map<string, string>()
  for (const pose of stored) {
    byId.set(pose.id, pose)
    byName.set(pose.name.toLowerCase(), pose.id)
  }
  for (const pose of specPoses ?? []) {
    const prior = byName.get(pose.name.toLowerCase())
    if (prior && prior !== pose.id) byId.delete(prior)
    byId.set(pose.id, pose)
    byName.set(pose.name.toLowerCase(), pose.id)
  }
  return [...byId.values()]
}

export function hydratePoses(spec: ModelSpec | null | undefined): ModelSpec | null {
  if (!spec) return spec ?? null
  const poses = mergePoses(spec.poses, loadStoredPoses(spec))
  if (poses.length === (spec.poses?.length ?? 0) && poses.every((pose, i) => pose.id === spec.poses?.[i]?.id)) {
    return spec.poses ? spec : poses.length ? { ...spec, poses } : spec
  }
  return { ...spec, poses }
}

export function nextPoseName(poses: SavedPose[], wanted?: string): string {
  const trimmed = wanted?.trim() ?? ''
  if (trimmed) return trimmed
  let n = poses.length + 1
  const taken = new Set(poses.map((pose) => pose.name.toLowerCase()))
  while (taken.has(`pose ${n}`)) n += 1
  return `Pose ${n}`
}

export function upsertPose(
  poses: SavedPose[],
  name: string,
  joints: SavedPose['joints'],
): { poses: SavedPose[]; pose: SavedPose } {
  const label = nextPoseName(poses, name)
  const existing = poses.find((pose) => pose.name.toLowerCase() === label.toLowerCase())
  const pose: SavedPose = existing
    ? { ...existing, name: label, joints }
    : { id: `pose-${Date.now().toString(36)}`, name: label, joints }
  return {
    pose,
    poses: existing ? poses.map((entry) => (entry.id === existing.id ? pose : entry)) : [...poses, pose],
  }
}
