import { deflateSync } from 'node:zlib'
import * as THREE from 'three'
import { buildGroupFromSpec, disposeBuiltGroup } from '../src/lib/buildMesh'
import type { ModelSpec } from '../src/lib/spec'

const FONT_5X7: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00100', '00100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
}

type WorldTri = {
  ax: number
  ay: number
  az: number
  bx: number
  by: number
  bz: number
  cx: number
  cy: number
  cz: number
  nx: number
  ny: number
  nz: number
  r: number
  g: number
  b: number
  doubleSide: boolean
}

function drawText(
  buf: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  text: string,
  color: [number, number, number],
  scale = 2,
): void {
  const upper = text.toUpperCase()
  let cx = x0
  for (const ch of upper) {
    const glyph = FONT_5X7[ch] ?? FONT_5X7[' ']
    for (let row = 0; row < 7; row += 1) {
      const line = glyph[row]
      for (let col = 0; col < 5; col += 1) {
        if (line[col] !== '1') continue
        for (let sy = 0; sy < scale; sy += 1) {
          for (let sx = 0; sx < scale; sx += 1) {
            const px = cx + col * scale + sx
            const py = y0 + row * scale + sy
            if (px < 0 || px >= width || py < 0 || py >= height) continue
            const idx = (py * width + px) * 4
            buf[idx] = color[0]
            buf[idx + 1] = color[1]
            buf[idx + 2] = color[2]
            buf[idx + 3] = 255
          }
        }
      }
    }
    cx += 6 * scale
  }
}

function collectWorldTriangles(group: THREE.Group): {
  tris: WorldTri[]
  box: THREE.Box3
} {
  group.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(group)
  const tris: WorldTri[] = []
  const va = new THREE.Vector3()
  const vb = new THREE.Vector3()
  const vc = new THREE.Vector3()
  const ab = new THREE.Vector3()
  const ac = new THREE.Vector3()
  const fn = new THREE.Vector3()

  group.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    const geo = child.geometry
    const pos = geo.attributes.position
    if (!pos) return
    const mat = Array.isArray(child.material) ? child.material[0] : child.material
    const color = mat instanceof THREE.MeshStandardMaterial ? mat.color : new THREE.Color('#c47a4a')
    const r = Math.round(Math.min(1, Math.max(0, color.r)) * 255)
    const g = Math.round(Math.min(1, Math.max(0, color.g)) * 255)
    const b = Math.round(Math.min(1, Math.max(0, color.b)) * 255)
    const doubleSide = mat?.side === THREE.DoubleSide
    const m = child.matrixWorld
    const idx = geo.index

    const emit = (ia: number, ib: number, ic: number) => {
      va.fromBufferAttribute(pos, ia).applyMatrix4(m)
      vb.fromBufferAttribute(pos, ib).applyMatrix4(m)
      vc.fromBufferAttribute(pos, ic).applyMatrix4(m)
      ab.subVectors(vb, va)
      ac.subVectors(vc, va)
      fn.crossVectors(ab, ac)
      const len = fn.length()
      if (len < 1e-8) return
      fn.divideScalar(len)
      tris.push({
        ax: va.x,
        ay: va.y,
        az: va.z,
        bx: vb.x,
        by: vb.y,
        bz: vb.z,
        cx: vc.x,
        cy: vc.y,
        cz: vc.z,
        nx: fn.x,
        ny: fn.y,
        nz: fn.z,
        r,
        g,
        b,
        doubleSide,
      })
    }

    if (idx) {
      const arr = idx.array
      for (let i = 0; i + 2 < arr.length; i += 3) emit(arr[i], arr[i + 1], arr[i + 2])
    } else {
      for (let i = 0; i + 2 < pos.count; i += 3) emit(i, i + 1, i + 2)
    }
  })

  return { tris, box }
}

function renderViewPanel(
  tris: WorldTri[],
  center: THREE.Vector3,
  radius: number,
  azimuthRad: number,
  elevationRad: number,
  size: number,
  label: string,
): Uint8Array {
  const rgba = new Uint8Array(size * size * 4)
  const depth = new Float32Array(size * size)
  depth.fill(1)

  for (let y = 0; y < size; y += 1) {
    const t = y / (size - 1)
    const br = Math.round(30 - t * 10)
    const bg = Math.round(23 - t * 8)
    const bb = Math.round(19 - t * 6)
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4
      rgba[i] = br
      rgba[i + 1] = bg
      rgba[i + 2] = bb
      rgba[i + 3] = 255
    }
  }

  const fovDeg = 36
  const dist = (radius / Math.sin(THREE.MathUtils.degToRad(fovDeg * 0.5))) * 1.18
  const cam = new THREE.PerspectiveCamera(fovDeg, 1, Math.max(0.05, dist * 0.05), dist * 8)
  const cosEl = Math.cos(elevationRad)
  cam.position.set(
    center.x + dist * Math.sin(azimuthRad) * cosEl,
    center.y + dist * Math.sin(elevationRad),
    center.z + dist * Math.cos(azimuthRad) * cosEl,
  )
  cam.lookAt(center)
  cam.updateMatrixWorld(true)
  const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)

  const keyDir = new THREE.Vector3(0.55, 0.78, 0.45).normalize()
  const fillDir = new THREE.Vector3(-0.6, 0.3, -0.45).normalize()
  const camPos = cam.position

  const projectPoint = (x: number, y: number, z: number) => {
    const e = vp.elements
    const w = e[3] * x + e[7] * y + e[11] * z + e[15]
    if (w <= 1e-5) return null
    const invW = 1 / w
    const ndcX = (e[0] * x + e[4] * y + e[8] * z + e[12]) * invW
    const ndcY = (e[1] * x + e[5] * y + e[9] * z + e[13]) * invW
    const ndcZ = (e[2] * x + e[6] * y + e[10] * z + e[14]) * invW
    return {
      x: (ndcX * 0.5 + 0.5) * size,
      y: (-ndcY * 0.5 + 0.5) * size,
      z: ndcZ * 0.5 + 0.5,
    }
  }

  const drawSegment = (
    p0: [number, number, number],
    p1: [number, number, number],
    col: [number, number, number],
  ) => {
    const a = projectPoint(p0[0], p0[1], p0[2])
    const b = projectPoint(p1[0], p1[1], p1[2])
    if (!a || !b) return
    const steps = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)))
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps
      const px = Math.round(a.x + (b.x - a.x) * t)
      const py = Math.round(a.y + (b.y - a.y) * t)
      const pz = a.z + (b.z - a.z) * t
      if (px < 0 || px >= size || py < 0 || py >= size) continue
      const idx = py * size + px
      if (pz < 0 || pz > depth[idx]) continue
      depth[idx] = pz
      const o = idx * 4
      rgba[o] = col[0]
      rgba[o + 1] = col[1]
      rgba[o + 2] = col[2]
    }
  }

  const gridHalf = Math.max(1, Math.ceil(radius * 1.3))
  const step = gridHalf > 3 ? 1 : 0.5
  for (let v = -gridHalf; v <= gridHalf + 1e-5; v += step) {
    const isAxis = Math.abs(v) < 1e-4
    const col: [number, number, number] = isAxis ? [92, 74, 58] : [54, 43, 35]
    drawSegment([v, 0, -gridHalf], [v, 0, gridHalf], col)
    drawSegment([-gridHalf, 0, v], [gridHalf, 0, v], col)
  }

  const nVec = new THREE.Vector3()
  const viewDir = new THREE.Vector3()

  for (const tri of tris) {
    nVec.set(tri.nx, tri.ny, tri.nz)
    viewDir.set(camPos.x - tri.ax, camPos.y - tri.ay, camPos.z - tri.az)
    const facing = nVec.dot(viewDir)
    if (facing <= 0 && !tri.doubleSide) continue
    if (facing < 0 && tri.doubleSide) nVec.negate()

    const pa = projectPoint(tri.ax, tri.ay, tri.az)
    const pb = projectPoint(tri.bx, tri.by, tri.bz)
    const pc = projectPoint(tri.cx, tri.cy, tri.cz)
    if (!pa || !pb || !pc) continue

    const area = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x)
    if (Math.abs(area) < 1e-4) continue

    const minX = Math.max(0, Math.floor(Math.min(pa.x, pb.x, pc.x)))
    const maxX = Math.min(size - 1, Math.ceil(Math.max(pa.x, pb.x, pc.x)))
    const minY = Math.max(0, Math.floor(Math.min(pa.y, pb.y, pc.y)))
    const maxY = Math.min(size - 1, Math.ceil(Math.max(pa.y, pb.y, pc.y)))
    if (minX > maxX || minY > maxY) continue

    const key = Math.max(0, nVec.dot(keyDir))
    const fill = Math.max(0, nVec.dot(fillDir))
    const hemi = 0.28 + 0.14 * (nVec.y * 0.5 + 0.5)
    const lit = Math.min(1.18, hemi + key * 0.72 + fill * 0.24)
    const sr = Math.min(255, Math.round(tri.r * lit))
    const sg = Math.min(255, Math.round(tri.g * lit))
    const sb = Math.min(255, Math.round(tri.b * lit))

    const invArea = 1 / area
    for (let py = minY; py <= maxY; py += 1) {
      const y = py + 0.5
      for (let px = minX; px <= maxX; px += 1) {
        const x = px + 0.5
        const w0 = ((pb.x - x) * (pc.y - y) - (pb.y - y) * (pc.x - x)) * invArea
        const w1 = ((pc.x - x) * (pa.y - y) - (pc.y - y) * (pa.x - x)) * invArea
        const w2 = 1 - w0 - w1
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue
        const z = w0 * pa.z + w1 * pb.z + w2 * pc.z
        if (z < 0 || z > 1) continue
        const pIdx = py * size + px
        if (z >= depth[pIdx]) continue
        depth[pIdx] = z
        const o = pIdx * 4
        rgba[o] = sr
        rgba[o + 1] = sg
        rgba[o + 2] = sb
        rgba[o + 3] = 255
      }
    }
  }

  drawText(rgba, size, size, 14, 14, label, [243, 230, 212], 2)
  return rgba
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const tag = Buffer.from(type, 'ascii')
  const body = Buffer.concat([tag, Buffer.from(data)])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}

export function encodePng(rgba: Uint8Array, width: number, height: number): Buffer {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1)
    raw[rowStart] = 0
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const idat = deflateSync(raw, { level: 6 })
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

export function renderContactSheetPng(spec: ModelSpec, panelSize = 512): {
  png: Buffer
  width: number
  height: number
  triangles: number
} {
  const group = buildGroupFromSpec(spec)
  const { tris, box } = collectWorldTriangles(group)
  disposeBuiltGroup(group)

  const sizeVec = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3())
  const center = box.isEmpty() ? new THREE.Vector3(0, 0.5, 0) : box.getCenter(new THREE.Vector3())
  const radius = Math.max(0.25, sizeVec.length() * 0.52)

  const views: { label: string; az: number; el: number; gx: number; gy: number }[] = [
    { label: 'FRONT', az: 0, el: THREE.MathUtils.degToRad(14), gx: 0, gy: 0 },
    { label: '3/4 RIGHT', az: THREE.MathUtils.degToRad(52), el: THREE.MathUtils.degToRad(22), gx: 1, gy: 0 },
    { label: 'BACK', az: Math.PI, el: THREE.MathUtils.degToRad(14), gx: 0, gy: 1 },
    { label: 'TOP 3/4', az: THREE.MathUtils.degToRad(-38), el: THREE.MathUtils.degToRad(48), gx: 1, gy: 1 },
  ]

  const footerH = 34
  const totalW = panelSize * 2
  const totalH = panelSize * 2 + footerH
  const sheet = new Uint8Array(totalW * totalH * 4)

  for (let i = 0; i < totalW * totalH; i += 1) {
    const o = i * 4
    sheet[o] = 18
    sheet[o + 1] = 13
    sheet[o + 2] = 10
    sheet[o + 3] = 255
  }

  for (const v of views) {
    const panel = renderViewPanel(tris, center, radius, v.az, v.el, panelSize, v.label)
    const ox = v.gx * panelSize
    const oy = v.gy * panelSize
    for (let y = 0; y < panelSize; y += 1) {
      const dst = ((oy + y) * totalW + ox) * 4
      const src = y * panelSize * 4
      sheet.set(panel.subarray(src, src + panelSize * 4), dst)
    }
  }

  for (let y = 0; y < panelSize * 2; y += 1) {
    for (const x of [panelSize - 1, panelSize]) {
      const o = (y * totalW + x) * 4
      sheet[o] = 66
      sheet[o + 1] = 48
      sheet[o + 2] = 34
    }
  }
  for (const y of [panelSize - 1, panelSize]) {
    for (let x = 0; x < totalW; x += 1) {
      const o = (y * totalW + x) * 4
      sheet[o] = 66
      sheet[o + 1] = 48
      sheet[o + 2] = 34
    }
  }

  const summary = `${spec.name}  ${sizeVec.x.toFixed(2)}X${sizeVec.y.toFixed(2)}X${sizeVec.z.toFixed(2)}M  ${tris.length} TRIS  ${spec.parts.length} PARTS`
  drawText(sheet, totalW, totalH, 14, panelSize * 2 + 10, summary, [255, 180, 84], 2)

  return {
    png: encodePng(sheet, totalW, totalH),
    width: totalW,
    height: totalH,
    triangles: tris.length,
  }
}
