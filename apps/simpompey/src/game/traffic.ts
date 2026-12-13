import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Cars read from neighbourhood height, a few zoom-ins below aerial. */
const TRAFFIC_VIEW = 2800;
const MAX_CARS = 180;
const LANE = 1.55;
const MIN_PATH = 42;
const JOIN_GAP = 9;
const LINK_GAP = 10;
const END_PAD = 14;
const END_CELL = 12;
const SPAWN_PER_FRAME = 14;
const QUIET_FLOW = 0.05;
const PAINT = [0xf0a23a, 0xe8f0f4, 0x2a3338, 0xc62828, 0x1565c0, 0x2e7d32, 0xf9a825, 0x6d4c41, 0x00838f];

type PathPt = { x: number; y: number; z: number; dist: number };
type Hop = { path: number; dist: number; dir: 1 | -1; align: number };
type RoadPath = {
  pts: PathPt[];
  length: number;
  flow: number;
  delay: number;
  hopsFwd: Hop[];
  hopsRev: Hop[];
};
type Car = {
  alive: boolean;
  path: number;
  prev: number;
  dist: number;
  speed: number;
  dir: 1 | -1;
  color: number;
  long: number;
  seg: number;
};
type Overlay = {
  cell: number;
  originX: number;
  originZ: number;
  cols: number;
  rows: number;
  flow: Uint8Array;
  delay: Uint8Array;
};
type End = { path: number; which: 0 | 1; x: number; z: number; tx: number; tz: number };

function b64Bytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function carGeometry(): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(1.68, 0.5, 3.55);
  body.translate(0, 0.54, 0);
  const cabin = new THREE.BoxGeometry(1.5, 0.42, 1.48);
  cabin.translate(0, 0.96, -0.18);
  const geo = mergeGeometries([body, cabin], false);
  body.dispose();
  cabin.dispose();
  return geo ?? new THREE.BoxGeometry(1.68, 0.72, 3.55).translate(0, 0.62, 0);
}

function extractRoadPaths(mesh: THREE.Mesh): RoadPath[] {
  const pos = mesh.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
  if (!pos || pos.count < 6 || pos.count % 3 !== 0) return [];
  const stations = pos.count / 3;
  const paths: RoadPath[] = [];
  let pts: PathPt[] = [];
  let length = 0;
  let prev: PathPt | null = null;
  let ptx = 0;
  let ptz = 0;

  const flush = () => {
    if (pts.length >= 2 && length >= MIN_PATH) {
      paths.push({ pts, length, flow: QUIET_FLOW, delay: 0, hopsFwd: [], hopsRev: [] });
    }
    pts = [];
    length = 0;
    prev = null;
    ptx = 0;
    ptz = 0;
  };

  for (let i = 0; i < stations; i++) {
    const ci = i * 3 + 1;
    const x = pos.getX(ci);
    const y = pos.getY(ci);
    const z = pos.getZ(ci);
    if (prev) {
      const dx = x - prev.x;
      const dz = z - prev.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.55) continue;
      const headingOk = ptx === 0 && ptz === 0 ? true : dx * ptx + dz * ptz > d * 0.45;
      const join = d < JOIN_GAP && headingOk;
      if (!join) flush();
      else {
        length += d;
        ptx = dx / d;
        ptz = dz / d;
      }
    }
    const pt = { x, y, z, dist: length };
    pts.push(pt);
    prev = pt;
  }
  flush();
  return paths;
}

function heading(path: RoadPath, which: 0 | 1): { tx: number; tz: number } {
  const pts = path.pts;
  const a = which === 0 ? pts[0] : pts[pts.length - 2];
  const b = which === 0 ? pts[1] : pts[pts.length - 1];
  const tx = (b?.x ?? 0) - (a?.x ?? 0);
  const tz = (b?.z ?? 0) - (a?.z ?? 0);
  const len = Math.hypot(tx, tz) || 1;
  return { tx: tx / len, tz: tz / len };
}

function atDist(path: RoadPath, dist: number, from = 0): { x: number; y: number; z: number; tx: number; tz: number; seg: number } {
  const pts = path.pts;
  const last = pts.length - 2;
  const d = Math.max(0, Math.min(path.length - 1e-4, dist));
  let i = Math.max(0, Math.min(last, from));
  if (pts[i].dist > d) i = 0;
  while (i < last && pts[i + 1].dist < d) i++;
  const a = pts[i];
  const b = pts[i + 1] ?? pts[i];
  const span = Math.max(0.01, b.dist - a.dist);
  const u = (d - a.dist) / span;
  const tx = b.x - a.x;
  const tz = b.z - a.z;
  const len = Math.hypot(tx, tz) || 1;
  return {
    x: a.x + (b.x - a.x) * u,
    y: a.y + (b.y - a.y) * u,
    z: a.z + (b.z - a.z) * u,
    tx: tx / len,
    tz: tz / len,
    seg: i,
  };
}

function sampleGrid(ov: Overlay, bytes: Uint8Array, x: number, z: number): number {
  const col = Math.floor((x - ov.originX) / ov.cell);
  const row = Math.floor((z - ov.originZ) / ov.cell);
  if (col < 0 || row < 0 || col >= ov.cols || row >= ov.rows) return 0;
  return (bytes[row * ov.cols + col] ?? 0) / 255;
}

function spacing(flow: number): number {
  const t = Math.max(0, Math.min(1, flow));
  return THREE.MathUtils.lerp(240, 30, Math.pow(t, 0.55));
}

function pickWeighted(weights: number[]): number {
  let total = 0;
  for (const w of weights) total += w;
  if (total <= 0) return (Math.random() * weights.length) | 0;
  let r = Math.random() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r <= 0) return i;
  }
  return weights.length - 1;
}

async function fetchOverlay(): Promise<Overlay | null> {
  try {
    const raw = (await fetch("./portsmouth-traffic.json?v=4").then((r) => {
      if (!r.ok) throw new Error(`traffic ${r.status}`);
      return r.json();
    })) as {
      cell: number;
      originX: number;
      originZ: number;
      cols: number;
      rows: number;
      flow: string;
      delay: string;
    };
    const flow = b64Bytes(raw.flow);
    const delay = b64Bytes(raw.delay);
    if (flow.length < raw.cols * raw.rows) return null;
    return {
      cell: raw.cell,
      originX: raw.originX,
      originZ: raw.originZ,
      cols: raw.cols,
      rows: raw.rows,
      flow,
      delay,
    };
  } catch (err) {
    console.warn("Traffic overlay failed to load:", err);
    return null;
  }
}

export class RoadTraffic {
  group = new THREE.Group();
  private paths: RoadPath[] = [];
  private cars: Car[] = [];
  private mesh: THREE.InstancedMesh | null = null;
  private dummy = new THREE.Object3D();
  private bins = new Map<string, number[]>();
  private cell = 90;
  private colors = new THREE.Color();

  constructor() {
    this.group.name = "road-traffic";
  }

  async load(mapScene: THREE.Object3D, roads: THREE.Object3D | null) {
    if (!(roads instanceof THREE.Mesh)) return;
    this.paths = extractRoadPaths(roads);
    if (this.paths.length === 0) return;
    const overlay = await fetchOverlay();
    this.scorePaths(overlay);
    this.linkEnds();
    this.buildBins();
    const geo = carGeometry();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: false });
    const mesh = new THREE.InstancedMesh(geo, mat, MAX_CARS);
    mesh.name = "cars";
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh = mesh;
    this.group.add(mesh);
    for (let i = 0; i < MAX_CARS; i++) {
      const color = PAINT[i % PAINT.length];
      this.cars.push({
        alive: false,
        path: 0,
        prev: -1,
        dist: 0,
        speed: 8,
        dir: 1,
        color,
        long: Math.random() < 0.08 ? 1.55 : 1,
        seg: 0,
      });
      mesh.setColorAt(i, this.colors.setHex(color));
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mapScene.add(this.group);
    this.group.visible = false;
  }

  update(dt: number, targetX: number, targetZ: number, viewDist: number, on: boolean) {
    const mesh = this.mesh;
    if (!mesh) return;
    const show = on && viewDist < TRAFFIC_VIEW && this.paths.length > 0;
    this.group.visible = show;
    if (!show) {
      mesh.count = 0;
      return;
    }

    const reach = THREE.MathUtils.clamp(160 + viewDist * 0.22, 220, 680);
    const nearby = this.nearbyPaths(targetX, targetZ, reach);
    if (nearby.length === 0) {
      for (const car of this.cars) car.alive = false;
      mesh.count = 0;
      return;
    }

    const want = this.demand(nearby, targetX, targetZ, reach);
    this.advance(dt, targetX, targetZ, reach);
    this.topUp(want, nearby, targetX, targetZ, reach);
    this.draw(mesh);
  }

  private scorePaths(overlay: Overlay | null) {
    for (const path of this.paths) {
      if (!overlay) {
        path.flow = 0.35;
        path.delay = 0.2;
        continue;
      }
      let flow = 0;
      let delay = 0;
      let w = 0;
      for (let i = 0; i < path.pts.length - 1; i++) {
        const a = path.pts[i];
        const b = path.pts[i + 1];
        const len = Math.max(0.01, b.dist - a.dist);
        const mx = (a.x + b.x) * 0.5;
        const mz = (a.z + b.z) * 0.5;
        flow += sampleGrid(overlay, overlay.flow, mx, mz) * len;
        delay += sampleGrid(overlay, overlay.delay, mx, mz) * len;
        w += len;
      }
      path.flow = w > 0 ? flow / w : 0;
      path.delay = w > 0 ? delay / w : 0;
    }
  }

  private linkEnds() {
    const ends: End[] = [];
    const bins = new Map<string, number[]>();
    const cell = END_CELL;
    const put = (e: End) => {
      const i = ends.length;
      ends.push(e);
      const k = `${Math.floor(e.x / cell)},${Math.floor(e.z / cell)}`;
      const bin = bins.get(k);
      if (bin) bin.push(i);
      else bins.set(k, [i]);
    };
    for (let p = 0; p < this.paths.length; p++) {
      const path = this.paths[p];
      const start = path.pts[0];
      const end = path.pts[path.pts.length - 1];
      const hs = heading(path, 0);
      const he = heading(path, 1);
      put({ path: p, which: 0, x: start.x, z: start.z, tx: hs.tx, tz: hs.tz });
      put({ path: p, which: 1, x: end.x, z: end.z, tx: he.tx, tz: he.tz });
    }
    const around = (x: number, z: number): number[] => {
      const cx = Math.floor(x / cell);
      const cz = Math.floor(z / cell);
      const found: number[] = [];
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const bin = bins.get(`${cx + dx},${cz + dz}`);
          if (bin) found.push(...bin);
        }
      }
      return found;
    };
    const hopsOf = (from: End, leaveTx: number, leaveTz: number): Hop[] => {
      const hops: Hop[] = [];
      for (const i of around(from.x, from.z)) {
        const e = ends[i];
        if (e.path === from.path) continue;
        const d = Math.hypot(e.x - from.x, e.z - from.z);
        if (d > LINK_GAP) continue;
        const intoTx = e.which === 0 ? e.tx : -e.tx;
        const intoTz = e.which === 0 ? e.tz : -e.tz;
        const align = leaveTx * intoTx + leaveTz * intoTz;
        if (align < -0.2) continue;
        hops.push({
          path: e.path,
          dist: e.which === 0 ? 0 : this.paths[e.path].length,
          dir: e.which === 0 ? 1 : -1,
          align,
        });
      }
      hops.sort((a, b) => b.align - a.align);
      return hops.slice(0, 8);
    };
    for (const e of ends) {
      const path = this.paths[e.path];
      if (e.which === 1) path.hopsFwd = hopsOf(e, e.tx, e.tz);
      else path.hopsRev = hopsOf(e, -e.tx, -e.tz);
    }
  }

  private demand(nearby: number[], x: number, z: number, reach: number): number {
    let cars = 0;
    for (const idx of nearby) {
      const path = this.paths[idx];
      const vis = this.visibleLength(path, x, z, reach);
      if (vis <= 0) continue;
      cars += vis / spacing(path.flow);
    }
    return THREE.MathUtils.clamp(Math.round(cars), 0, MAX_CARS);
  }

  private visibleLength(path: RoadPath, x: number, z: number, reach: number): number {
    const r2 = reach * reach;
    let vis = 0;
    const pts = path.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const mx = (a.x + b.x) * 0.5 - x;
      const mz = (a.z + b.z) * 0.5 - z;
      if (mx * mx + mz * mz <= r2) vis += b.dist - a.dist;
    }
    return vis;
  }

  private advance(dt: number, x: number, z: number, reach: number) {
    const kill = reach * 1.14;
    for (const car of this.cars) {
      if (!car.alive) continue;
      const path = this.paths[car.path];
      if (!path) {
        car.alive = false;
        continue;
      }
      car.dist += car.speed * car.dir * dt;
      if (car.dist >= path.length) this.leave(car, 1);
      else if (car.dist <= 0) this.leave(car, -1);
      const here = atDist(this.paths[car.path], car.dist, car.seg);
      car.seg = here.seg;
      if (Math.hypot(here.x - x, here.z - z) > kill) car.alive = false;
    }
  }

  private leave(car: Car, end: 1 | -1) {
    const path = this.paths[car.path];
    const hops = end === 1 ? path.hopsFwd : path.hopsRev;
    const hop = this.pickHop(hops, car.prev);
    if (hop) {
      car.prev = car.path;
      car.path = hop.path;
      car.dist = hop.dist;
      car.dir = hop.dir;
      car.seg = 0;
      this.applySpeed(car);
      return;
    }
    car.dir = end === 1 ? -1 : 1;
    car.dist = end === 1 ? path.length : 0;
  }

  private pickHop(hops: Hop[], prev: number): Hop | null {
    if (hops.length === 0) return null;
    const opts = hops.filter((h) => h.path !== prev);
    const pool = opts.length ? opts : hops;
    const weights = pool.map((h) => {
      const flow = this.paths[h.path]?.flow ?? 0;
      return (0.3 + 0.7 * Math.max(0, h.align)) * (QUIET_FLOW + flow);
    });
    return pool[pickWeighted(weights)] ?? null;
  }

  private topUp(want: number, nearby: number[], x: number, z: number, reach: number) {
    let living = 0;
    for (const car of this.cars) if (car.alive) living++;
    if (living > want + 8) {
      this.cullExtras(living - want, x, z);
      return;
    }
    let spawned = 0;
    while (living < want && spawned < SPAWN_PER_FRAME) {
      const slot = this.cars.find((c) => !c.alive);
      if (!slot) break;
      if (!this.placeCar(slot, nearby, x, z, reach)) break;
      living++;
      spawned++;
    }
  }

  private cullExtras(n: number, x: number, z: number) {
    const living = this.cars.filter((c) => c.alive);
    living.sort((a, b) => {
      const pa = atDist(this.paths[a.path], a.dist, a.seg);
      const pb = atDist(this.paths[b.path], b.dist, b.seg);
      return Math.hypot(pb.x - x, pb.z - z) - Math.hypot(pa.x - x, pa.z - z);
    });
    for (let i = 0; i < n && i < living.length; i++) living[i].alive = false;
  }

  private draw(mesh: THREE.InstancedMesh) {
    let drawn = 0;
    for (const car of this.cars) {
      if (!car.alive) continue;
      const path = this.paths[car.path];
      if (!path) continue;
      const here = atDist(path, car.dist, car.seg);
      const side = car.dir;
      const lx = here.tz * LANE * side;
      const lz = -here.tx * LANE * side;
      const tx = here.tx * car.dir;
      const tz = here.tz * car.dir;
      this.dummy.position.set(here.x + lx, here.y + 0.02, here.z + lz);
      this.dummy.scale.set(1.25, 1.25, car.long * 1.2);
      this.dummy.rotation.set(0, Math.atan2(tx, tz), 0);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(drawn, this.dummy.matrix);
      mesh.setColorAt(drawn, this.colors.setHex(car.color));
      drawn++;
    }
    mesh.count = drawn;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private buildBins() {
    const cell = this.cell;
    for (let p = 0; p < this.paths.length; p++) {
      const pts = this.paths[p].pts;
      let last = "";
      for (let i = 0; i < pts.length; i += 2) {
        const k = `${Math.floor(pts[i].x / cell)},${Math.floor(pts[i].z / cell)}`;
        if (k === last) continue;
        last = k;
        const bin = this.bins.get(k);
        if (bin) {
          if (bin[bin.length - 1] !== p) bin.push(p);
        } else this.bins.set(k, [p]);
      }
    }
  }

  private nearbyPaths(x: number, z: number, reach: number): number[] {
    const cell = this.cell;
    const ring = Math.ceil(reach / cell);
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    const found: number[] = [];
    const seen = new Set<number>();
    for (let dz = -ring; dz <= ring; dz++) {
      for (let dx = -ring; dx <= ring; dx++) {
        const bin = this.bins.get(`${cx + dx},${cz + dz}`);
        if (!bin) continue;
        for (const p of bin) {
          if (seen.has(p)) continue;
          seen.add(p);
          found.push(p);
        }
      }
    }
    return found;
  }

  private placeCar(car: Car, nearby: number[], x: number, z: number, reach: number): boolean {
    const weights: number[] = [];
    const visOf: number[] = [];
    for (const idx of nearby) {
      const path = this.paths[idx];
      const vis = this.visibleLength(path, x, z, reach);
      visOf.push(vis);
      weights.push(vis * (QUIET_FLOW + path.flow));
    }
    for (let n = 0; n < 10; n++) {
      const choice = pickWeighted(weights);
      const pick = nearby[choice];
      const path = this.paths[pick];
      if (!path || path.length <= END_PAD * 2) continue;
      const vis = visOf[choice];
      if (vis <= 0) continue;
      const dist = this.spawnDist(path, x, z, reach);
      if (dist === null) continue;
      const here = atDist(path, dist, 0);
      if (Math.hypot(here.x - x, here.z - z) > reach) continue;
      car.alive = true;
      car.path = pick;
      car.prev = -1;
      car.dist = dist;
      car.seg = here.seg;
      car.dir = Math.random() < 0.5 ? 1 : -1;
      car.long = Math.random() < 0.08 ? 1.55 : 1;
      this.applySpeed(car);
      return true;
    }
    return false;
  }

  private spawnDist(path: RoadPath, x: number, z: number, reach: number): number | null {
    const r2 = reach * reach;
    const lo = END_PAD;
    const hi = path.length - END_PAD;
    if (hi <= lo) return null;
    const spans: Array<{ a: number; b: number }> = [];
    const pts = path.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const mx = (a.x + b.x) * 0.5 - x;
      const mz = (a.z + b.z) * 0.5 - z;
      if (mx * mx + mz * mz > r2) continue;
      const sa = Math.max(lo, a.dist);
      const sb = Math.min(hi, b.dist);
      if (sb > sa) spans.push({ a: sa, b: sb });
    }
    if (spans.length === 0) return null;
    let total = 0;
    for (const s of spans) total += s.b - s.a;
    let r = Math.random() * total;
    for (const s of spans) {
      const len = s.b - s.a;
      if (r <= len) return s.a + r;
      r -= len;
    }
    return spans[0].a;
  }

  private applySpeed(car: Car) {
    const delay = this.paths[car.path]?.delay ?? 0;
    car.speed = THREE.MathUtils.lerp(13.2, 4.8, delay) * (0.88 + Math.random() * 0.28);
  }
}
