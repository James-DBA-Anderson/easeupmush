import { measureSpecBounds } from './buildMesh'
import { expandSpecRecipes } from './recipes'
import { bindSkeleton } from './skeleton'
import {
  HUMANOID_ROLES,
  PART_SHAPES,
  type CsgModifier,
  type HumanoidRole,
  type MirrorAxis,
  type ModelGroup,
  type ModelPart,
  type ModelSpec,
  type PartShape,
} from './spec'

export type SpecValidationResult = {
  ok: boolean
  errors: string[]
  warnings: string[]
  spec: ModelSpec | null
  stats?: {
    parts: number
    groups: number
    triangles: number
    bounds: {
      min: [number, number, number]
      max: [number, number, number]
      size: [number, number, number]
    }
  }
}

const MIRROR_AXES = new Set<MirrorAxis>(['x', 'y', 'z'])
const CSG_OPS = new Set(['union', 'subtract', 'intersect'])
const DENSITIES = new Set(['chunky', 'medium', 'fine'])
const ROLE_SET = new Set<string>(HUMANOID_ROLES)

function isVec3(v: unknown): v is [number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === 'number' && Number.isFinite(n))
  )
}

function isVec2(v: unknown): v is [number, number] {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    v.every((n) => typeof n === 'number' && Number.isFinite(n))
  )
}

function validateCsgModifier(
  mod: unknown,
  prefix: string,
  errors: string[],
): mod is CsgModifier {
  if (!mod || typeof mod !== 'object') {
    errors.push(`${prefix}: CSG modifier must be an object`)
    return false
  }
  const rec = mod as Record<string, unknown>
  if (!CSG_OPS.has(String(rec.op))) {
    errors.push(`${prefix}: CSG op must be union, subtract, or intersect`)
  }
  if (!PART_SHAPES.includes(rec.shape as PartShape)) {
    errors.push(`${prefix}: unknown CSG shape "${String(rec.shape)}"`)
  }
  if (rec.position !== undefined && !isVec3(rec.position)) {
    errors.push(`${prefix}: CSG position must be [x, y, z]`)
  }
  if (rec.rotation !== undefined && !isVec3(rec.rotation)) {
    errors.push(`${prefix}: CSG rotation must be [rx, ry, rz]`)
  }
  if (rec.scale !== undefined && (!isVec3(rec.scale) || rec.scale.some((n) => n <= 0))) {
    errors.push(`${prefix}: CSG scale must be positive [sx, sy, sz]`)
  }
  return true
}

export function validateSpec(raw: unknown): SpecValidationResult {
  const errors: string[] = []
  const warnings: string[] = []

  if (!raw || typeof raw !== 'object') {
    return { ok: false, errors: ['Spec root must be a JSON object'], warnings, spec: null }
  }

  const input = raw as Record<string, unknown>
  const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : 'model'
  if (typeof input.name !== 'string' || !input.name.trim()) {
    warnings.push('Missing "name"; defaulting to "model"')
  }
  const kind = typeof input.kind === 'string' && input.kind.trim() ? input.kind.trim() : 'prop'
  const style = typeof input.style === 'string' && input.style.trim() ? input.style.trim() : 'clay'
  const density = DENSITIES.has(String(input.density))
    ? (input.density as ModelSpec['density'])
    : 'medium'
  if (input.density !== undefined && !DENSITIES.has(String(input.density))) {
    warnings.push(`Unknown density "${String(input.density)}"; using "medium"`)
  }

  const rawParts = Array.isArray(input.parts) ? input.parts : []
  const rawRecipes = Array.isArray(input.recipes) ? input.recipes : []
  const rawGroups = Array.isArray(input.groups) ? input.groups : []

  if (!rawParts.length && !rawRecipes.length) {
    errors.push('Spec must contain a non-empty "parts" array (or "recipes")')
    return { ok: false, errors, warnings, spec: null }
  }

  let baseSpec: ModelSpec = {
    name,
    kind,
    style,
    density,
    parts: rawParts as ModelPart[],
    ...(rawGroups.length ? { groups: rawGroups as ModelGroup[] } : {}),
    ...(input.skeleton && typeof input.skeleton === 'object'
      ? { skeleton: input.skeleton as ModelSpec['skeleton'] }
      : {}),
    ...(Array.isArray(input.poses) ? { poses: input.poses as ModelSpec['poses'] } : {}),
  }

  if (rawRecipes.length) {
    baseSpec = expandSpecRecipes(baseSpec, rawRecipes)
  }

  const ids = new Set<string>()
  const groupIds = new Set<string>()
  for (let i = 0; i < (baseSpec.groups ?? []).length; i += 1) {
    const g = baseSpec.groups![i] as unknown as Record<string, unknown>
    const gid = typeof g?.id === 'string' ? g.id : ''
    if (!gid) {
      errors.push(`groups[${i}]: missing string "id"`)
      continue
    }
    if (ids.has(gid)) errors.push(`groups[${i}]: duplicate id "${gid}"`)
    ids.add(gid)
    groupIds.add(gid)
    if (!isVec3(g.position)) errors.push(`groups[${i}] (${gid}): position must be [x, y, z]`)
    if (g.rotation !== undefined && !isVec3(g.rotation)) {
      errors.push(`groups[${i}] (${gid}): rotation must be [rx, ry, rz]`)
    }
    if (g.scale !== undefined && (!isVec3(g.scale) || (g.scale as number[]).some((n) => n <= 0))) {
      errors.push(`groups[${i}] (${gid}): scale must be positive [sx, sy, sz]`)
    }
  }

  for (let i = 0; i < baseSpec.parts.length; i += 1) {
    const p = baseSpec.parts[i] as unknown as Record<string, unknown>
    const pid = typeof p?.id === 'string' ? p.id : ''
    if (!pid) {
      errors.push(`parts[${i}]: missing string "id"`)
      continue
    }
    if (ids.has(pid)) errors.push(`parts[${i}]: duplicate id "${pid}"`)
    ids.add(pid)

    if (!PART_SHAPES.includes(p.shape as PartShape)) {
      errors.push(`parts[${i}] (${pid}): invalid shape "${String(p.shape)}" (expected one of ${PART_SHAPES.join(', ')})`)
    }
    if (!isVec3(p.position)) errors.push(`parts[${i}] (${pid}): position must be finite [x, y, z]`)
    if (!isVec3(p.rotation)) errors.push(`parts[${i}] (${pid}): rotation must be finite [rx, ry, rz]`)
    if (!isVec3(p.scale) || (p.scale as number[]).some((n) => n <= 0)) {
      errors.push(`parts[${i}] (${pid}): scale must be positive [sx, sy, sz]`)
    }
    if (typeof p.color !== 'string' || !p.color.trim()) {
      errors.push(`parts[${i}] (${pid}): missing color string`)
    }
    if (typeof p.roughness !== 'number' || !Number.isFinite(p.roughness) || p.roughness < 0 || p.roughness > 1) {
      warnings.push(`parts[${i}] (${pid}): roughness should be between 0 and 1`)
    }
    if (typeof p.metalness !== 'number' || !Number.isFinite(p.metalness) || p.metalness < 0 || p.metalness > 1) {
      warnings.push(`parts[${i}] (${pid}): metalness should be between 0 and 1`)
    }
    if (p.taper !== undefined && (!isVec2(p.taper) || p.taper[0] <= 0 || p.taper[1] <= 0)) {
      errors.push(`parts[${i}] (${pid}): taper must be positive [bottom, top]`)
    }
    if (p.arc !== undefined && (typeof p.arc !== 'number' || !Number.isFinite(p.arc) || p.arc <= 0)) {
      errors.push(`parts[${i}] (${pid}): arc must be a positive number (radians)`)
    }
    if (p.bevel !== undefined && (typeof p.bevel !== 'number' || !Number.isFinite(p.bevel) || p.bevel < 0)) {
      errors.push(`parts[${i}] (${pid}): bevel must be >= 0`)
    }
    if (p.mirror !== undefined && !MIRROR_AXES.has(p.mirror as MirrorAxis)) {
      errors.push(`parts[${i}] (${pid}): mirror must be "x", "y", or "z"`)
    }
    if (p.shape === 'lathe' && p.profile !== undefined) {
      if (!Array.isArray(p.profile) || p.profile.length < 2 || !p.profile.every(isVec2)) {
        errors.push(`parts[${i}] (${pid}): lathe profile must be >= 2 [radius, y] pairs`)
      }
    }
    if (p.shape === 'extrude' && p.outline !== undefined) {
      if (!Array.isArray(p.outline) || p.outline.length < 3 || !p.outline.every(isVec2)) {
        errors.push(`parts[${i}] (${pid}): extrude outline must be >= 3 [x, y] pairs`)
      }
    }
    if (p.shape === 'tube' && p.path !== undefined) {
      if (!Array.isArray(p.path) || p.path.length < 2 || !p.path.every(isVec3)) {
        errors.push(`parts[${i}] (${pid}): tube path must be >= 2 [x, y, z] points`)
      }
    }
    if (p.role !== undefined && !ROLE_SET.has(String(p.role as HumanoidRole))) {
      warnings.push(`parts[${i}] (${pid}): unknown humanoid role "${String(p.role)}"`)
    }
    if (p.csg !== undefined) {
      if (!Array.isArray(p.csg)) {
        errors.push(`parts[${i}] (${pid}): csg must be an array`)
      } else {
        p.csg.forEach((mod, j) => validateCsgModifier(mod, `parts[${i}].csg[${j}]`, errors))
      }
    }
  }

  // Parent references & cycle detection
  const parentOf = new Map<string, string | undefined>()
  for (const g of baseSpec.groups ?? []) parentOf.set(g.id, g.parent)
  for (const p of baseSpec.parts) parentOf.set(p.id, p.parent)

  for (const [id, parent] of parentOf) {
    if (!parent) continue
    if (parent === id) {
      errors.push(`Node "${id}" cannot parent itself`)
      continue
    }
    if (!ids.has(parent)) {
      errors.push(`Node "${id}" references missing parent "${parent}"`)
      continue
    }
    const seen = new Set<string>([id])
    let cur: string | undefined = parent
    while (cur) {
      if (seen.has(cur)) {
        errors.push(`Parent cycle detected involving "${id}"`)
        break
      }
      seen.add(cur)
      cur = parentOf.get(cur)
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors, warnings, spec: null }
  }

  const boundSpec = bindSkeleton(baseSpec)
  const bounds = measureSpecBounds(boundSpec)
  if (bounds.min[1] < -0.04 || bounds.min[1] > 0.08) {
    warnings.push(
      `Model bottom sits at y=${bounds.min[1].toFixed(3)}m (consider passing --ground or calling groundAndCenterSpec)`,
    )
  }
  const maxDim = Math.max(...bounds.size)
  if (maxDim > 20) {
    warnings.push(`Large model bounds (${bounds.size.map((n) => n.toFixed(2)).join(' × ')}m)`)
  } else if (maxDim < 0.05) {
    warnings.push(`Very small model bounds (${bounds.size.map((n) => n.toFixed(3)).join(' × ')}m)`)
  }

  return {
    ok: true,
    errors,
    warnings,
    spec: boundSpec,
    stats: {
      parts: boundSpec.parts.length,
      groups: boundSpec.groups?.length ?? 0,
      triangles: bounds.triangles,
      bounds: {
        min: bounds.min,
        max: bounds.max,
        size: bounds.size,
      },
    },
  }
}
