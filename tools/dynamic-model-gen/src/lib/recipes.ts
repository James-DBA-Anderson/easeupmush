import { EXTRUDE_PRESETS, PART_SHAPES, TUBE_PRESETS, type ModelGroup, type ModelPart, type ModelSpec, type PartShape } from './spec'

function num(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

function vec3(v: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(v) || v.length < 2) return fallback
  return [num(v[0], fallback[0]), num(v[1], fallback[1]), num(v[2], fallback[2])]
}

function hex(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback
  if (/^#?[0-9a-fA-F]{6}$/.test(raw)) return raw.startsWith('#') ? raw : `#${raw}`
  return fallback
}

export function uniquePartId(existing: Iterable<string>, base: string): string {
  const used = new Set(existing)
  const clean = base.replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'part'
  if (!used.has(clean)) return clean
  let n = 2
  while (used.has(`${clean}-${n}`)) n += 1
  return `${clean}-${n}`
}

export function makeWheelAssembly(
  existingIds: Iterable<string>,
  opts?: {
    id?: string
    parent?: string
    position?: [number, number, number]
    radius?: number
    tireColor?: string
    rimColor?: string
  },
): { group: ModelGroup; parts: ModelPart[] } {
  const used = new Set(existingIds)
  const groupId = uniquePartId(used, opts?.id ?? 'wheel')
  used.add(groupId)
  const tireId = uniquePartId(used, `${groupId}-tire`)
  used.add(tireId)
  const rimId = uniquePartId(used, `${groupId}-rim`)
  used.add(rimId)
  const hubId = uniquePartId(used, `${groupId}-hub`)
  const scale = Math.max(0.15, opts?.radius ?? 0.42)
  const tireColor = opts?.tireColor ?? '#26282c'
  const rimColor = opts?.rimColor ?? '#c8ced6'
  const group: ModelGroup = {
    id: groupId,
    label: 'Wheel',
    ...(opts?.parent ? { parent: opts.parent } : {}),
    position: opts?.position ?? [0, scale * 0.5, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  }
  const parts: ModelPart[] = [
    {
      id: tireId,
      label: 'Tire',
      shape: 'torus',
      parent: groupId,
      position: [0, 0, 0],
      rotation: [0, Math.PI / 2, 0],
      scale: [scale, scale, scale * 0.72],
      color: tireColor,
      roughness: 0.85,
      metalness: 0.05,
    },
    {
      id: rimId,
      label: 'Rim',
      shape: 'cylinder',
      parent: groupId,
      position: [0, 0, 0],
      rotation: [0, 0, Math.PI / 2],
      scale: [scale * 0.62, scale * 0.16, scale * 0.62],
      color: rimColor,
      roughness: 0.35,
      metalness: 0.65,
    },
    {
      id: hubId,
      label: 'Hub',
      shape: 'cylinder',
      parent: groupId,
      position: [0, 0, 0],
      rotation: [0, 0, Math.PI / 2],
      scale: [scale * 0.22, scale * 0.24, scale * 0.22],
      color: '#4b5058',
      roughness: 0.45,
      metalness: 0.5,
    },
  ]
  return { group, parts }
}

export function makeArchAssembly(
  existingIds: Iterable<string>,
  opts?: {
    id?: string
    parent?: string
    position?: [number, number, number]
    color?: string
  },
): { part: ModelPart } {
  const id = uniquePartId(existingIds, opts?.id ?? 'arch')
  const archPreset = EXTRUDE_PRESETS.find((p) => p.id === 'arch') ?? EXTRUDE_PRESETS[0]
  return {
    part: {
      id,
      label: 'Arch',
      shape: 'extrude',
      ...(opts?.parent ? { parent: opts.parent } : {}),
      position: opts?.position ?? [0, 0.5, 0],
      rotation: [0, 0, 0],
      scale: [0.9, 0.9, 0.7],
      outline: archPreset.outline,
      depth: 0.48,
      bevel: 0.03,
      color: opts?.color ?? '#c8b39a',
      roughness: 0.82,
      metalness: 0.04,
    },
  }
}

export function makeHandlePart(
  existingIds: Iterable<string>,
  opts?: {
    id?: string
    parent?: string
    position?: [number, number, number]
    color?: string
  },
): ModelPart {
  const id = uniquePartId(existingIds, opts?.id ?? 'handle')
  const handlePreset = TUBE_PRESETS.find((p) => p.id === 'handle') ?? TUBE_PRESETS[0]
  return {
    id,
    label: 'Handle',
    shape: 'tube',
    ...(opts?.parent ? { parent: opts.parent } : {}),
    position: opts?.position ?? [0, 0.55, 0],
    rotation: [0, 0, 0],
    scale: [0.55, 0.55, 0.55],
    path: handlePreset.path,
    radius: 0.085,
    closed: false,
    color: opts?.color ?? '#b86e42',
    roughness: 0.68,
    metalness: 0.08,
  }
}

export function makeEyePair(
  existingIds: Iterable<string>,
  opts?: {
    parent?: string
    spread?: number
    y?: number
    z?: number
    size?: number
    color?: string
  },
): ModelPart[] {
  const used = new Set(existingIds)
  const spread = Math.abs(opts?.spread ?? 0.14)
  const y = opts?.y ?? 0.08
  const z = opts?.z ?? 0.22
  const size = Math.max(0.03, opts?.size ?? 0.055)
  const color = opts?.color ?? '#1a1814'
  const out: ModelPart[] = []
  for (const side of [-1, 1] as const) {
    const base = side < 0 ? 'eye-l' : 'eye-r'
    const id = uniquePartId(used, base)
    used.add(id)
    out.push({
      id,
      label: side < 0 ? 'Eye L' : 'Eye R',
      shape: 'sphere',
      ...(opts?.parent ? { parent: opts.parent } : {}),
      position: [side * spread, y, z],
      rotation: [0, 0, 0],
      scale: [size, size, size],
      color,
      roughness: 0.35,
      metalness: 0.04,
    })
  }
  return out
}

export function makeRadialRing(
  existingIds: Iterable<string>,
  opts?: {
    count?: number
    radius?: number
    center?: [number, number, number]
    parent?: string
    template?: Partial<ModelPart>
  },
): ModelPart[] {
  const used = new Set(existingIds)
  const count = Math.max(3, Math.min(24, Math.round(opts?.count ?? 6)))
  const radius = Math.max(0.08, opts?.radius ?? 0.38)
  const [cx, cy, cz] = opts?.center ?? [0, 0.3, 0]
  const tpl = opts?.template
  const baseId = tpl?.id ? `${tpl.id}-ring` : 'spoke'
  const scale: [number, number, number] = tpl?.scale ?? [0.12, 0.12, 0.26]
  const shape: PartShape = tpl?.shape ?? 'box'
  const color = tpl?.color ?? '#c47a4a'
  const out: ModelPart[] = []
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2
    const id = uniquePartId(used, `${baseId}-${i + 1}`)
    used.add(id)
    out.push({
      id,
      label: `${tpl?.label ?? 'Ring'} ${i + 1}`,
      shape,
      ...(opts?.parent ?? tpl?.parent ? { parent: opts?.parent ?? tpl?.parent } : {}),
      position: [
        Number((cx + Math.sin(angle) * radius).toFixed(4)),
        cy,
        Number((cz + Math.cos(angle) * radius).toFixed(4)),
      ],
      rotation: [tpl?.rotation?.[0] ?? 0, angle + (tpl?.rotation?.[1] ?? 0), tpl?.rotation?.[2] ?? 0],
      scale: [...scale],
      color,
      roughness: tpl?.roughness ?? 0.7,
      metalness: tpl?.metalness ?? 0.08,
      ...(tpl?.taper ? { taper: [...tpl.taper] as [number, number] } : {}),
      ...(tpl?.bevel != null ? { bevel: tpl.bevel } : {}),
    })
  }
  return out
}

/** Composable recipes specs can declare under `recipes` instead of hand-placing every piece. */
export function expandRecipes(parts: ModelPart[], raw: unknown): ModelPart[] {
  if (!Array.isArray(raw) || !raw.length) return parts
  const next = [...parts]
  const has = (id: string) => next.some((part) => part.id === id)
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const kind = String(rec.kind ?? rec.type ?? '').toLowerCase()
    if (kind === 'eyes') {
      const parent = String(rec.parent ?? 'head')
      if (!next.some((part) => part.id === parent)) continue
      const eyes = makeEyePair(
        next.map((p) => p.id),
        {
          parent,
          spread: num(rec.spread, 0.16),
          y: num(rec.y, 0.08),
          z: num(rec.z, 0.18),
          size: num(rec.size, 0.055),
          color: hex(rec.color, '#1a1814'),
        },
      )
      next.push(...eyes)
      continue
    }
    if (kind === 'pair') {
      const id = String(rec.id ?? 'limb').replace(/[^a-z0-9-]/gi, '').slice(0, 24) || 'limb'
      const parent = rec.parent != null ? String(rec.parent) : undefined
      const shapeName = String(rec.shape ?? 'capsule').toLowerCase()
      const shape = PART_SHAPES.includes(shapeName as PartShape) ? (shapeName as PartShape) : 'capsule'
      const pos = vec3(rec.position, [0.4, 0.2, 0])
      const rot = vec3(rec.rotation, [0, 0, 0.4])
      const scale = vec3(rec.scale, [0.12, 0.36, 0.12])
      const color = hex(rec.color, '#c47a4a')
      const gap = Math.abs(num(rec.gap, pos[0] || 0.4))
      for (const side of [-1, 1] as const) {
        const pid = `${id}-${side < 0 ? 'l' : 'r'}`
        if (has(pid)) continue
        next.push({
          id: pid,
          label: String(rec.label ?? id),
          shape,
          parent: parent && next.some((part) => part.id === parent) ? parent : undefined,
          position: [side * gap, pos[1], pos[2]],
          rotation: [rot[0], rot[1], side * Math.abs(rot[2])],
          scale,
          color,
          roughness: num(rec.roughness, 0.72),
          metalness: num(rec.metalness, 0.04),
        })
      }
      continue
    }
    if (kind === 'handle') {
      const parent = rec.parent != null ? String(rec.parent) : undefined
      next.push(
        makeHandlePart(
          next.map((p) => p.id),
          {
            id: rec.id != null ? String(rec.id) : undefined,
            parent: parent && next.some((p) => p.id === parent) ? parent : undefined,
            position: vec3(rec.position, [0, 0.55, 0]),
            color: hex(rec.color, '#b86e42'),
          },
        ),
      )
      continue
    }
    if (kind === 'arch') {
      const parent = rec.parent != null ? String(rec.parent) : undefined
      const { part } = makeArchAssembly(
        next.map((p) => p.id),
        {
          id: rec.id != null ? String(rec.id) : undefined,
          parent: parent && next.some((p) => p.id === parent) ? parent : undefined,
          position: vec3(rec.position, [0, 0.5, 0]),
          color: hex(rec.color, '#c8b39a'),
        },
      )
      next.push(part)
      continue
    }
    if (kind === 'ring') {
      const parent = rec.parent != null ? String(rec.parent) : undefined
      const shapeName = String(rec.shape ?? 'box').toLowerCase()
      const shape = PART_SHAPES.includes(shapeName as PartShape) ? (shapeName as PartShape) : 'box'
      const ring = makeRadialRing(
        next.map((p) => p.id),
        {
          count: num(rec.count, 6),
          radius: num(rec.radius, 0.38),
          center: vec3(rec.position, [0, 0.3, 0]),
          parent: parent && next.some((p) => p.id === parent) ? parent : undefined,
          template: {
            id: rec.id != null ? String(rec.id) : 'spoke',
            label: rec.label != null ? String(rec.label) : 'Spoke',
            shape,
            scale: vec3(rec.scale, [0.12, 0.12, 0.26]),
            color: hex(rec.color, '#c47a4a'),
          },
        },
      )
      next.push(...ring)
    }
  }
  return next
}

export function expandSpecRecipes(spec: ModelSpec, rawRecipes: unknown): ModelSpec {
  if (!Array.isArray(rawRecipes) || !rawRecipes.length) return spec
  const groups = [...(spec.groups ?? [])]
  let parts = [...spec.parts]
  const nonWheel: unknown[] = []
  for (const item of rawRecipes) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (String(rec.kind ?? rec.type ?? '').toLowerCase() === 'wheel') {
      const used = [
        ...parts.map((p) => p.id),
        ...groups.map((g) => g.id),
      ]
      const { group, parts: wheelParts } = makeWheelAssembly(used, {
        id: rec.id != null ? String(rec.id) : undefined,
        parent: rec.parent != null ? String(rec.parent) : undefined,
        position: vec3(rec.position, [0, 0.25, 0]),
        radius: num(rec.radius, 0.42),
        tireColor: hex(rec.tireColor, '#26282c'),
        rimColor: hex(rec.rimColor, '#c8ced6'),
      })
      groups.push(group)
      parts.push(...wheelParts)
    } else {
      nonWheel.push(item)
    }
  }
  if (nonWheel.length) parts = expandRecipes(parts, nonWheel)
  return {
    ...spec,
    parts,
    ...(groups.length ? { groups } : {}),
  }
}

export function dropBadParents(parts: ModelPart[], extraIds: Iterable<string> = []): ModelPart[] {
  const ids = new Set(parts.map((part) => part.id))
  for (const id of extraIds) ids.add(id)
  return parts.map((part) => {
    const parent = part.parent
    if (!parent || parent === part.id || !ids.has(parent)) {
      const { parent: _drop, ...rest } = part
      return rest
    }
    return part
  })
}

export function breakParentCycles(parts: ModelPart[]): ModelPart[] {
  const byId = new Map(parts.map((part) => [part.id, part]))
  return parts.map((part) => {
    const seen = new Set<string>()
    let cur = part.parent
    while (cur) {
      if (seen.has(cur) || cur === part.id) {
        const { parent: _drop, ...rest } = part
        return rest
      }
      seen.add(cur)
      cur = byId.get(cur)?.parent
    }
    return part
  })
}

export function worldOffset(parts: ModelPart[], part: ModelPart): [number, number, number] {
  const byId = new Map(parts.map((item) => [item.id, item]))
  let x = part.position[0]
  let y = part.position[1]
  let z = part.position[2]
  let cur = part.parent
  let hops = 0
  while (cur && hops < 12) {
    hops += 1
    const parent = byId.get(cur)
    if (!parent) break
    x += parent.position[0]
    y += parent.position[1]
    z += parent.position[2]
    cur = parent.parent
  }
  return [x, y, z]
}
