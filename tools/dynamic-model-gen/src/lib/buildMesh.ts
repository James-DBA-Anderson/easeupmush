import * as THREE from 'three'
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg'
import {
  EXTRUDE_PRESETS,
  LATHE_PRESETS,
  TUBE_PRESETS,
  type CsgModifier,
  type CsgOpKind,
  type MirrorAxis,
  type ModelGroup,
  type ModelPart,
  type ModelSpec,
  type PartAnchor,
  type PartGeometryFields,
} from './spec'

const GEOMETRY_KEYS: (keyof PartGeometryFields)[] = [
  'taper',
  'arc',
  'bevel',
  'mirror',
  'profile',
  'outline',
  'depth',
  'path',
  'radius',
  'closed',
  'csg',
]

function applyAnchor(mesh: THREE.Mesh, anchor: PartAnchor | undefined): void {
  if (anchor === 'y-') mesh.position.y = -0.5 * mesh.scale.y
  else if (anchor === 'y+') mesh.position.y = 0.5 * mesh.scale.y
}

function segs(density: ModelSpec['density']): { w: number; h: number } {
  if (density === 'chunky') return { w: 6, h: 4 }
  if (density === 'fine') return { w: 16, h: 10 }
  return { w: 10, h: 7 }
}

function clampArc(arc: number | undefined): number {
  if (arc == null || !Number.isFinite(arc)) return Math.PI * 2
  return Math.max(0.15, Math.min(Math.PI * 2, arc))
}

function applyTaper(geo: THREE.BufferGeometry, taper: [number, number] | undefined): void {
  if (!taper) return
  const [bottom, top] = taper
  if (!Number.isFinite(bottom) || !Number.isFinite(top)) return
  if (Math.abs(bottom - 1) < 1e-4 && Math.abs(top - 1) < 1e-4) return
  const pos = geo.attributes.position
  if (!pos) return
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i)
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const span = maxY - minY
  if (span < 1e-5) return
  for (let i = 0; i < pos.count; i += 1) {
    const t = (pos.getY(i) - minY) / span
    const factor = bottom + (top - bottom) * t
    pos.setX(i, pos.getX(i) * factor)
    pos.setZ(i, pos.getZ(i) * factor)
  }
  pos.needsUpdate = true
  geo.computeVertexNormals()
}

function bevelBoxGeometry(bevel: number, density: ModelSpec['density']): THREE.BufferGeometry {
  const b = Math.min(0.24, Math.max(0.005, bevel))
  const inner = Math.max(0.04, 1 - b * 2)
  const half = inner / 2
  const shape = new THREE.Shape()
  shape.moveTo(-half, -half)
  shape.lineTo(half, -half)
  shape.lineTo(half, half)
  shape.lineTo(-half, half)
  shape.closePath()
  const bevelSegments = density === 'chunky' ? 1 : density === 'fine' ? 4 : 2
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: inner,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments,
    curveSegments: bevelSegments,
  })
  geo.center()
  return geo
}

function extrudeShapeGeometry(
  outline: [number, number][] | undefined,
  depth: number | undefined,
  bevel: number | undefined,
  density: ModelSpec['density'],
): THREE.BufferGeometry {
  const pts = outline && outline.length >= 3 ? outline : EXTRUDE_PRESETS[0].outline
  const shape = new THREE.Shape()
  shape.moveTo(pts[0][0], pts[0][1])
  for (let i = 1; i < pts.length; i += 1) {
    shape.lineTo(pts[i][0], pts[i][1])
  }
  shape.closePath()
  const d = Math.max(0.02, depth ?? 0.44)
  const b = Math.max(0, Math.min(0.15, bevel ?? 0.04))
  const bevelSegments = b > 0.002 ? (density === 'chunky' ? 1 : density === 'fine' ? 3 : 2) : 0
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: d,
    bevelEnabled: b > 0.002,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments,
    curveSegments: density === 'chunky' ? 4 : density === 'fine' ? 10 : 6,
  })
  geo.translate(0, 0, -d / 2)
  return geo
}

function latheShapeGeometry(
  profile: [number, number][] | undefined,
  arc: number | undefined,
  density: ModelSpec['density'],
): THREE.BufferGeometry {
  const pts = (profile && profile.length >= 2 ? profile : LATHE_PRESETS[0].profile).map(
    ([r, y]) => new THREE.Vector2(Math.max(0, r), y),
  )
  const { w } = segs(density)
  const segments = Math.max(10, w * 2)
  return new THREE.LatheGeometry(pts, segments, 0, clampArc(arc))
}

function capTubeEnds(geo: THREE.BufferGeometry, radialSegments: number): THREE.BufferGeometry {
  const pos = geo.attributes.position
  const index = geo.index
  if (!pos || !index) return geo
  const stride = radialSegments + 1
  const ringCount = Math.floor(pos.count / stride)
  if (ringCount < 2) return geo

  const startCenter = new THREE.Vector3()
  const endCenter = new THREE.Vector3()
  const endOffset = (ringCount - 1) * stride
  for (let j = 0; j < radialSegments; j += 1) {
    startCenter.x += pos.getX(j)
    startCenter.y += pos.getY(j)
    startCenter.z += pos.getZ(j)
    endCenter.x += pos.getX(endOffset + j)
    endCenter.y += pos.getY(endOffset + j)
    endCenter.z += pos.getZ(endOffset + j)
  }
  startCenter.divideScalar(radialSegments)
  endCenter.divideScalar(radialSegments)

  const positions = new Float32Array((pos.count + 2) * 3)
  positions.set(pos.array as Float32Array)
  const startIdx = pos.count
  const endIdx = pos.count + 1
  positions[startIdx * 3] = startCenter.x
  positions[startIdx * 3 + 1] = startCenter.y
  positions[startIdx * 3 + 2] = startCenter.z
  positions[endIdx * 3] = endCenter.x
  positions[endIdx * 3 + 1] = endCenter.y
  positions[endIdx * 3 + 2] = endCenter.z

  const origIdx = index.array
  const newIndices: number[] = []
  for (let i = 0; i < origIdx.length; i += 1) newIndices.push(origIdx[i])
  for (let j = 0; j < radialSegments; j += 1) {
    newIndices.push(startIdx, j + 1, j)
    newIndices.push(endIdx, endOffset + j, endOffset + j + 1)
  }

  const out = geo.clone()
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  if (geo.attributes.uv) {
    const uv = geo.attributes.uv
    const uvs = new Float32Array((pos.count + 2) * 2)
    uvs.set(uv.array as Float32Array)
    uvs[startIdx * 2] = 0.5
    uvs[startIdx * 2 + 1] = 0.5
    uvs[endIdx * 2] = 0.5
    uvs[endIdx * 2 + 1] = 0.5
    out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  }
  out.setIndex(newIndices)
  out.computeVertexNormals()
  geo.dispose()
  return out
}

function tubeShapeGeometry(
  path: [number, number, number][] | undefined,
  radius: number | undefined,
  closed: boolean | undefined,
  density: ModelSpec['density'],
): THREE.BufferGeometry {
  const pts = path && path.length >= 2 ? path : TUBE_PRESETS[0].path
  const curve = new THREE.CatmullRomCurve3(
    pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
    Boolean(closed),
  )
  const tubularSegments = Math.max(
    14,
    pts.length * (density === 'fine' ? 12 : density === 'chunky' ? 5 : 8),
  )
  const radialSegments = density === 'fine' ? 14 : density === 'chunky' ? 6 : 10
  const r = Math.max(0.012, Math.min(0.45, radius ?? 0.085))
  const geo = new THREE.TubeGeometry(curve, tubularSegments, r, radialSegments, Boolean(closed))
  return closed ? geo : capTubeEnds(geo, radialSegments)
}

function csgOpConstant(op: CsgOpKind) {
  if (op === 'subtract') return SUBTRACTION
  if (op === 'intersect') return INTERSECTION
  return ADDITION
}

function ensureCsgGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const next = geo
  if (!next.attributes.normal) next.computeVertexNormals()
  return next
}

type CsgGeo = ConstructorParameters<typeof Brush>[0]
type CsgMat = ConstructorParameters<typeof Brush>[1]
type CsgMat4 = Parameters<Brush['applyMatrix4']>[0]

export function evaluateCsgGeometries(
  aGeo: THREE.BufferGeometry,
  aMatrix: THREE.Matrix4,
  bGeo: THREE.BufferGeometry,
  bMatrix: THREE.Matrix4,
  op: CsgOpKind,
): THREE.BufferGeometry {
  const evaluator = new Evaluator()
  evaluator.useGroups = false
  evaluator.attributes = ['position', 'normal']

  const mat = new THREE.MeshStandardMaterial()
  const brushA = new Brush(ensureCsgGeometry(aGeo.clone()) as unknown as CsgGeo, mat as unknown as CsgMat)
  brushA.applyMatrix4(aMatrix as unknown as CsgMat4)
  brushA.updateMatrixWorld(true)

  const brushB = new Brush(ensureCsgGeometry(bGeo.clone()) as unknown as CsgGeo, mat as unknown as CsgMat)
  brushB.applyMatrix4(bMatrix as unknown as CsgMat4)
  brushB.updateMatrixWorld(true)

  const result = evaluator.evaluate(brushA, brushB, csgOpConstant(op))
  const out = result.geometry as unknown as THREE.BufferGeometry
  out.computeVertexNormals()

  brushA.geometry.dispose()
  brushB.geometry.dispose()
  mat.dispose()
  return out
}

function applyCsgModifiers(
  baseGeo: THREE.BufferGeometry,
  modifiers: CsgModifier[] | undefined,
  density: ModelSpec['density'],
): THREE.BufferGeometry {
  if (!modifiers?.length) return baseGeo
  const evaluator = new Evaluator()
  evaluator.useGroups = false
  evaluator.attributes = ['position', 'normal']

  const mat = new THREE.MeshStandardMaterial()
  let current = new Brush(ensureCsgGeometry(baseGeo) as unknown as CsgGeo, mat as unknown as CsgMat)
  current.updateMatrixWorld(true)

  for (const mod of modifiers) {
    const cutterPart: ModelPart = {
      id: 'csg-cutter',
      label: 'cutter',
      shape: mod.shape,
      position: mod.position ?? [0, 0, 0],
      rotation: mod.rotation ?? [0, 0, 0],
      scale: mod.scale ?? [1, 1, 1],
      taper: mod.taper,
      arc: mod.arc,
      bevel: mod.bevel,
      profile: mod.profile,
      outline: mod.outline,
      depth: mod.depth,
      path: mod.path,
      radius: mod.radius,
      closed: mod.closed,
      color: '#ffffff',
      roughness: 0.7,
      metalness: 0.05,
    }
    const cutterGeo = buildBaseGeometry(cutterPart, density)
    const cutter = new Brush(ensureCsgGeometry(cutterGeo) as unknown as CsgGeo, mat as unknown as CsgMat)
    cutter.position.set(...cutterPart.position)
    cutter.rotation.set(...cutterPart.rotation)
    cutter.scale.set(...cutterPart.scale)
    cutter.updateMatrixWorld(true)

    const next = evaluator.evaluate(current, cutter, csgOpConstant(mod.op))
    current.geometry.dispose()
    cutter.geometry.dispose()
    current = next
    current.updateMatrixWorld(true)
  }

  const out = current.geometry as unknown as THREE.BufferGeometry
  out.computeVertexNormals()
  mat.dispose()
  return out
}

function buildBaseGeometry(part: PartGeometryFields & { shape: ModelPart['shape'] }, density: ModelSpec['density']): THREE.BufferGeometry {
  const { w, h } = segs(density)
  const arc = clampArc(part.arc)
  let geo: THREE.BufferGeometry
  switch (part.shape) {
    case 'box':
      geo =
        part.bevel && part.bevel > 0.002
          ? bevelBoxGeometry(part.bevel, density)
          : new THREE.BoxGeometry(1, 1, 1)
      break
    case 'cylinder':
      geo = new THREE.CylinderGeometry(0.5, 0.5, 1, Math.max(w, 8), 1, false, 0, arc)
      break
    case 'cone':
      geo = new THREE.ConeGeometry(0.5, 1, Math.max(w, 8), 1, false, 0, arc)
      break
    case 'torus':
      geo = new THREE.TorusGeometry(0.35, 0.16, h, w, arc)
      break
    case 'capsule': {
      geo = new THREE.CapsuleGeometry(0.5, 1, h, w)
      geo.scale(1, 0.5, 1)
      break
    }
    case 'lathe':
      geo = latheShapeGeometry(part.profile, part.arc, density)
      break
    case 'extrude':
      geo = extrudeShapeGeometry(part.outline, part.depth, part.bevel, density)
      break
    case 'tube':
      geo = tubeShapeGeometry(part.path, part.radius, part.closed, density)
      break
    default:
      geo = new THREE.SphereGeometry(0.5, w, h, 0, arc)
  }
  applyTaper(geo, part.taper)
  return geo
}

export function geometryFor(part: ModelPart, density: ModelSpec['density']): THREE.BufferGeometry {
  const base = buildBaseGeometry(part, density)
  return applyCsgModifiers(base, part.csg, density)
}

export function pickGeometryFields(source: Partial<PartGeometryFields>): PartGeometryFields {
  const out: PartGeometryFields = {}
  for (const key of GEOMETRY_KEYS) {
    const val = source[key]
    if (val !== undefined) {
      ;(out as Record<string, unknown>)[key] = Array.isArray(val) ? structuredClone(val) : val
    }
  }
  return out
}

export function readGeometryUserData(object: THREE.Object3D): PartGeometryFields {
  return pickGeometryFields((object.userData.partGeo as Partial<PartGeometryFields> | undefined) ?? {})
}

export function writeGeometryUserData(object: THREE.Object3D, fields: Partial<PartGeometryFields>): void {
  const clean = pickGeometryFields(fields)
  if (Object.keys(clean).length) object.userData.partGeo = clean
  else delete object.userData.partGeo
}

/** Reflect vertex positions and flip triangle winding so the mirror has positive scale. */
export function buildMirrorGeometry(source: THREE.BufferGeometry, axis: MirrorAxis): THREE.BufferGeometry {
  const geo = source.clone()
  const pos = geo.attributes.position
  const norm = geo.attributes.normal
  const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2
  if (pos) {
    for (let i = 0; i < pos.count; i += 1) {
      if (axisIdx === 0) pos.setX(i, -pos.getX(i))
      else if (axisIdx === 1) pos.setY(i, -pos.getY(i))
      else pos.setZ(i, -pos.getZ(i))
    }
    pos.needsUpdate = true
  }
  if (norm) {
    for (let i = 0; i < norm.count; i += 1) {
      if (axisIdx === 0) norm.setX(i, -norm.getX(i))
      else if (axisIdx === 1) norm.setY(i, -norm.getY(i))
      else norm.setZ(i, -norm.getZ(i))
    }
    norm.needsUpdate = true
  }
  if (geo.index) {
    const arr = geo.index.array as Uint16Array | Uint32Array
    for (let i = 0; i + 2 < arr.length; i += 3) {
      const tmp = arr[i + 1]
      arr[i + 1] = arr[i + 2]
      arr[i + 2] = tmp
    }
    geo.index.needsUpdate = true
  } else if (pos) {
    const flipAttr = (attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
      if (!(attr instanceof THREE.BufferAttribute)) return
      const itemSize = attr.itemSize
      const arr = attr.array as Float32Array
      for (let i = 0; i + 2 < attr.count; i += 3) {
        for (let k = 0; k < itemSize; k += 1) {
          const i1 = (i + 1) * itemSize + k
          const i2 = (i + 2) * itemSize + k
          const tmp = arr[i1]
          arr[i1] = arr[i2]
          arr[i2] = tmp
        }
      }
      attr.needsUpdate = true
    }
    for (const name of Object.keys(geo.attributes)) {
      flipAttr(geo.attributes[name])
    }
  }
  return geo
}

export function mirrorLocalTransform(
  position: THREE.Vector3,
  rotation: THREE.Euler,
  axis: MirrorAxis,
): { position: THREE.Vector3; rotation: THREE.Euler } {
  const pos = position.clone()
  const q = new THREE.Quaternion().setFromEuler(rotation)
  if (axis === 'x') {
    pos.x = -pos.x
    q.set(q.x, -q.y, -q.z, q.w)
  } else if (axis === 'y') {
    pos.y = -pos.y
    q.set(-q.x, q.y, -q.z, q.w)
  } else {
    pos.z = -pos.z
    q.set(-q.x, -q.y, q.z, q.w)
  }
  return {
    position: pos,
    rotation: new THREE.Euler().setFromQuaternion(q),
  }
}

export function needsDoubleSide(part: Pick<ModelPart, 'arc'>): boolean {
  return part.arc != null && part.arc < Math.PI * 2 - 0.01
}

export function meshFromPart(part: ModelPart, density: ModelSpec['density'] = 'medium'): THREE.Mesh {
  const geo = geometryFor(part, density)
  const mat = new THREE.MeshStandardMaterial({
    color: part.color,
    roughness: part.roughness,
    metalness: part.metalness,
    side: needsDoubleSide(part) ? THREE.DoubleSide : THREE.FrontSide,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = part.label || part.id
  mesh.userData.partId = part.id
  mesh.userData.shape = part.shape
  writeGeometryUserData(mesh, part)
  if (part.role) mesh.userData.role = part.role
  if (part.anchor) mesh.userData.anchor = part.anchor
  mesh.position.set(...part.position)
  mesh.rotation.set(...part.rotation)
  mesh.scale.set(...part.scale)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

/** Pivot that holds a part’s TRS so parent scale does not squash children. */
export function partHandle(object: THREE.Object3D): THREE.Object3D {
  const parent = object.parent
  if (parent?.userData.partPivot && parent.userData.partId === object.userData.partId) {
    return parent
  }
  return object
}

export function makeGroupPivot(entry: ModelGroup): THREE.Group {
  const pivot = new THREE.Group()
  pivot.name = entry.label || entry.id
  pivot.userData.partId = entry.id
  pivot.userData.isGroup = true
  pivot.position.set(...entry.position)
  pivot.rotation.set(...entry.rotation)
  pivot.scale.set(...entry.scale)
  return pivot
}

export function makeMirrorPivot(sourceMesh: THREE.Mesh, sourcePivot: THREE.Object3D, axis: MirrorAxis): THREE.Group {
  const partId = String(sourceMesh.userData.partId)
  const mirrorId = `${partId}__mirror`
  const mGeo = buildMirrorGeometry(sourceMesh.geometry, axis)
  const mMat =
    sourceMesh.material instanceof THREE.Material ? sourceMesh.material.clone() : new THREE.MeshStandardMaterial()
  const mMesh = new THREE.Mesh(mGeo, mMat)
  mMesh.name = `${sourceMesh.name} (mirror)`
  mMesh.userData.partId = mirrorId
  mMesh.userData.mirrorOf = partId
  mMesh.userData.shape = sourceMesh.userData.shape
  mMesh.position.copy(sourceMesh.position)
  if (axis === 'x') mMesh.position.x = -sourceMesh.position.x
  else if (axis === 'y') mMesh.position.y = -sourceMesh.position.y
  else mMesh.position.z = -sourceMesh.position.z
  mMesh.scale.copy(sourceMesh.scale)
  mMesh.castShadow = true
  mMesh.receiveShadow = true

  const mPivot = new THREE.Group()
  mPivot.name = `${sourcePivot.name} (mirror)`
  mPivot.userData.partId = mirrorId
  mPivot.userData.partPivot = true
  mPivot.userData.mirrorOf = partId
  const mirrored = mirrorLocalTransform(sourcePivot.position, sourcePivot.rotation, axis)
  mPivot.position.copy(mirrored.position)
  mPivot.rotation.copy(mirrored.rotation)
  mPivot.scale.copy(sourcePivot.scale)
  mPivot.add(mMesh)
  return mPivot
}

export function buildGroupFromSpec(spec: ModelSpec): THREE.Group {
  const group = new THREE.Group()
  group.name = spec.name || 'model'
  const pivots = new Map<string, THREE.Group>()
  const mirrorEntries: { part: ModelPart; pivot: THREE.Group; mesh: THREE.Mesh }[] = []

  for (const entry of spec.groups ?? []) {
    pivots.set(entry.id, makeGroupPivot(entry))
  }
  for (const part of spec.parts) {
    const mesh = meshFromPart(part, spec.density)
    const pivot = new THREE.Group()
    pivot.name = part.label || part.id
    pivot.userData.partId = part.id
    pivot.userData.partPivot = true
    if (part.role) pivot.userData.role = part.role
    if (part.anchor) pivot.userData.anchor = part.anchor
    pivot.position.copy(mesh.position)
    pivot.rotation.copy(mesh.rotation)
    mesh.position.set(0, 0, 0)
    mesh.rotation.set(0, 0, 0)
    applyAnchor(mesh, part.anchor)
    pivot.add(mesh)
    pivots.set(part.id, pivot)
    if (part.mirror) {
      mirrorEntries.push({ part, pivot, mesh })
    }
  }
  const attach = (id: string, parentId?: string) => {
    const pivot = pivots.get(id)
    if (!pivot) return
    const parent = parentId ? pivots.get(parentId) : undefined
    if (parent && parent !== pivot) parent.add(pivot)
    else group.add(pivot)
  }
  for (const entry of spec.groups ?? []) attach(entry.id, entry.parent)
  for (const part of spec.parts) attach(part.id, part.parent)

  for (const { part, pivot, mesh } of mirrorEntries) {
    if (!part.mirror) continue
    const mPivot = makeMirrorPivot(mesh, pivot, part.mirror)
    const parent = pivot.parent ?? group
    parent.add(mPivot)
  }
  return group
}

export function disposeBuiltGroup(group: THREE.Object3D): void {
  group.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    child.geometry.dispose()
    if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose())
    else child.material?.dispose()
  })
}

export function measureSpecBounds(spec: ModelSpec): {
  min: [number, number, number]
  max: [number, number, number]
  size: [number, number, number]
  center: [number, number, number]
  triangles: number
} {
  const group = buildGroupFromSpec(spec)
  group.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(group)
  let triangles = 0
  group.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    const geo = child.geometry
    triangles += geo.index ? Math.floor(geo.index.count / 3) : Math.floor((geo.attributes.position?.count ?? 0) / 3)
  })
  disposeBuiltGroup(group)
  if (box.isEmpty()) {
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0], center: [0, 0, 0], triangles }
  }
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  return {
    min: [box.min.x, box.min.y, box.min.z],
    max: [box.max.x, box.max.y, box.max.z],
    size: [size.x, size.y, size.z],
    center: [center.x, center.y, center.z],
    triangles,
  }
}

/** Shift all root nodes so the Box3 rests on y = 0 and is centered on x = 0, z = 0. */
export function groundAndCenterSpec(spec: ModelSpec): ModelSpec {
  const bounds = measureSpecBounds(spec)
  const dx = -bounds.center[0]
  const dy = -bounds.min[1]
  const dz = -bounds.center[2]
  if (Math.abs(dx) < 1e-5 && Math.abs(dy) < 1e-5 && Math.abs(dz) < 1e-5) {
    return spec
  }
  const nodeIds = new Set<string>([
    ...spec.parts.map((p) => p.id),
    ...(spec.groups ?? []).map((g) => g.id),
  ])
  const isRoot = (parent?: string) => !parent || !nodeIds.has(parent)
  const shift = (pos: [number, number, number]): [number, number, number] => [
    Number((pos[0] + dx).toFixed(4)),
    Number((pos[1] + dy).toFixed(4)),
    Number((pos[2] + dz).toFixed(4)),
  ]
  const parts = spec.parts.map((p) =>
    isRoot(p.parent) ? { ...p, position: shift(p.position) } : p,
  )
  const groups = spec.groups?.map((g) =>
    isRoot(g.parent) ? { ...g, position: shift(g.position) } : g,
  )
  const skeleton = spec.skeleton
    ? {
        ...spec.skeleton,
        joints: spec.skeleton.joints.map((j) =>
          !j.parent ? { ...j, restPosition: shift(j.restPosition) } : j,
        ),
      }
    : undefined
  return {
    ...spec,
    parts,
    ...(groups ? { groups } : {}),
    ...(skeleton ? { skeleton } : {}),
  }
}
