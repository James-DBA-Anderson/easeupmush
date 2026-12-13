import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CityBuilder, ZONE_META, ZONE, type MilitiaSite } from "./builder";
import { HarbourTraffic } from "./ships";
import { inPortseaXZ, osmLocal, PORTSEA_SOUTH, PORTSEA_WEST, PORTSEA_NORTH, PORTSEA_EAST } from "./geo";

const COLOUR = ZONE_META[ZONE.defence].color;
const PAINT = [0x4d5c32, 0x3a4a28, 0x2c3d55, 0x6b6a38];
const TRUCK = 0x3f4a2e;
const MIN_WATER = 0.55;
const PERSON_SPACING = 9.5;
const YARD_STRIDE = 5;

type DrapeFn = (x: number, z: number) => THREE.Vector3 | null;
type BlockFn = (x: number, z: number) => boolean;

function pointInPoly(x: number, z: number, pts: Array<{ x: number; z: number }>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const zi = pts[i].z;
    const zj = pts[j].z;
    const xi = pts[i].x;
    const xj = pts[j].x;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

function inFoot(x: number, z: number, b: MilitiaSite, pad = 0): boolean {
  if (x < b.minX - pad || x > b.maxX + pad || z < b.minZ - pad || z > b.maxZ + pad) return false;
  return pointInPoly(x, z, b.pts);
}

export function personGeometry(): THREE.BufferGeometry {
  const torso = new THREE.BoxGeometry(0.42, 0.72, 0.28);
  torso.translate(0, 1.02, 0);
  const head = new THREE.BoxGeometry(0.22, 0.24, 0.22);
  head.translate(0, 1.5, 0);
  const legs = new THREE.BoxGeometry(0.38, 0.7, 0.24);
  legs.translate(0, 0.35, 0);
  const geo = mergeGeometries([torso, head, legs], false);
  torso.dispose();
  head.dispose();
  legs.dispose();
  return geo ?? new THREE.BoxGeometry(0.4, 1.7, 0.28).translate(0, 0.85, 0);
}

export function truckGeometry(): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(1.82, 0.72, 4.2);
  body.translate(0, 0.78, 0);
  const cab = new THREE.BoxGeometry(1.7, 0.62, 1.35);
  cab.translate(0, 1.32, 1.15);
  const bed = new THREE.BoxGeometry(1.74, 0.42, 2.2);
  bed.translate(0, 1.18, -0.7);
  const geo = mergeGeometries([body, cab, bed], false);
  body.dispose();
  cab.dispose();
  bed.dispose();
  return geo ?? new THREE.BoxGeometry(1.82, 1.1, 4.2).translate(0, 0.7, 0);
}

function wantedPeople(area: number): number {
  if (area < 70) return 0;
  return Math.max(1, Math.min(14, Math.round(Math.sqrt(area) / 4.2)));
}

function wantedTrucks(area: number): number {
  if (area < 1200) return 0;
  return Math.min(3, 1 + Math.floor((area - 1200) / 2000));
}

function outwardRing(site: MilitiaSite, inset: number, spacing: number, limit: number): Array<{ x: number; z: number; yaw: number }> {
  const pts = site.pts;
  if (pts.length < 2 || spacing <= 0 || limit <= 0) return [];
  const out: Array<{ x: number; z: number; yaw: number }> = [];
  let carry = spacing * 0.35;
  for (let i = 0, j = pts.length - 1; i < pts.length && out.length < limit; j = i++) {
    const ax = pts[j].x;
    const az = pts[j].z;
    const bx = pts[i].x;
    const bz = pts[i].z;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.8) continue;
    let nx = dz / len;
    let nz = -dx / len;
    const mx = (ax + bx) * 0.5;
    const mz = (az + bz) * 0.5;
    if (pointInPoly(mx + nx * 0.5, mz + nz * 0.5, pts)) {
      nx = -nx;
      nz = -nz;
    }
    const yaw = Math.atan2(nx, nz);
    let d = carry;
    while (d <= len && out.length < limit) {
      const u = d / len;
      out.push({ x: ax + dx * u + nx * inset, z: az + dz * u + nz * inset, yaw });
      d += spacing;
    }
    carry = d - len;
  }
  return out;
}

export class MilitiaForce {
  group = new THREE.Group();
  count = 0;
  vehicleCount = 0;
  buildingCount = 0;
  private dummy = new THREE.Object3D();
  private colors = new THREE.Color();
  private marks: THREE.Object3D[] = [];

  constructor() {
    this.group.name = "militia";
  }

  load(
    mapScene: THREE.Object3D,
    builder: CityBuilder,
    harbour: HarbourTraffic | null,
    sampleGround: (x: number, z: number) => number | null,
  ) {
    const sw = osmLocal(PORTSEA_SOUTH, PORTSEA_WEST);
    const ne = osmLocal(PORTSEA_NORTH, PORTSEA_EAST);
    const sites = builder.militiaSitesInRect(sw.x, sw.y, ne.x, ne.y);
    this.buildingCount = sites.length;
    const drape: DrapeFn = (x, z) => {
      const probe = new THREE.Vector3(x, 40, z);
      mapScene.localToWorld(probe);
      const ground = sampleGround(probe.x, probe.z);
      if (ground === null || ground < MIN_WATER) return null;
      const at = new THREE.Vector3(probe.x, ground, probe.z);
      mapScene.worldToLocal(at);
      return at;
    };
    const blocked: BlockFn = (x, z) => sites.some((s) => inFoot(x, z, s, 0.4));

    this.addOutlines(sites);
    const people = this.placePeople(sites, builder, sw, ne, drape, blocked);
    const trucks = this.placeTrucks(sites, builder, sw, ne, drape, blocked);
    this.count = people;
    this.vehicleCount = trucks + this.markShips(harbour, drape);
    this.group.visible = false;
    mapScene.add(this.group);
  }

  setVisible(on: boolean) {
    this.group.visible = on;
    for (const mark of this.marks) mark.visible = on;
  }

  applyLosses(n: number) {
    const lost = Math.max(0, Math.min(this.count, Math.round(n)));
    if (!lost) return 0;
    this.count -= lost;
    const mesh = this.group.getObjectByName("militia-people") as THREE.InstancedMesh | undefined;
    if (mesh) {
      mesh.count = this.count;
      mesh.instanceMatrix.needsUpdate = true;
    }
    return lost;
  }

  private addOutlines(sites: MilitiaSite[]) {
    const y = 1.25;
    const pos: number[] = [];
    for (const b of sites) {
      const n = b.pts.length;
      if (n < 2) continue;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        pos.push(b.pts[j].x, y, b.pts[j].z, b.pts[i].x, y, b.pts[i].z);
      }
    }
    if (!pos.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const lines = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({
        color: COLOUR,
        transparent: true,
        opacity: 0.92,
        depthTest: true,
        depthWrite: false,
      }),
    );
    lines.name = "militia-buildings";
    lines.renderOrder = 8;
    lines.frustumCulled = false;
    this.group.add(lines);
  }

  private placePeople(
    sites: MilitiaSite[],
    builder: CityBuilder,
    sw: { x: number; y: number },
    ne: { x: number; y: number },
    drape: DrapeFn,
    blocked: BlockFn,
  ): number {
    const spots: Array<{ x: number; z: number; yaw: number }> = [];
    for (const site of sites) {
      const want = wantedPeople(site.area);
      if (!want) continue;
      const spacing = Math.max(6.5, Math.min(14, PERSON_SPACING + site.area / 2800));
      for (const p of outwardRing(site, 2.1, spacing, want)) {
        if (blocked(p.x, p.z)) continue;
        spots.push(p);
      }
    }
    builder.walkMilitiaGround(sw.x, sw.y, ne.x, ne.y, (x, z, occupied) => {
      if (occupied) return;
      const col = Math.round(x / 16);
      const row = Math.round(z / 16);
      if (col % YARD_STRIDE || row % YARD_STRIDE) return;
      if (blocked(x, z)) return;
      spots.push({ x, z, yaw: ((col * 13 + row * 7) % 360) * (Math.PI / 180) });
    });

    const placed: Array<{ at: THREE.Vector3; yaw: number; color: number }> = [];
    for (let i = 0; i < spots.length; i++) {
      const p = spots[i];
      const at = drape(p.x, p.z);
      if (!at) continue;
      placed.push({ at, yaw: p.yaw, color: PAINT[i % PAINT.length] });
    }
    if (!placed.length) return 0;
    const mesh = new THREE.InstancedMesh(
      personGeometry(),
      new THREE.MeshLambertMaterial({ vertexColors: false }),
      placed.length,
    );
    mesh.name = "militia-people";
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const dummy = this.dummy;
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      dummy.position.copy(p.at);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, this.colors.setHex(p.color));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
    return placed.length;
  }

  private placeTrucks(
    sites: MilitiaSite[],
    builder: CityBuilder,
    sw: { x: number; y: number },
    ne: { x: number; y: number },
    drape: DrapeFn,
    blocked: BlockFn,
  ): number {
    const spots: Array<{ x: number; z: number; yaw: number }> = [];
    for (const site of sites) {
      const want = wantedTrucks(site.area);
      if (!want) continue;
      for (const p of outwardRing(site, 5.4, 18, want)) {
        if (blocked(p.x, p.z)) continue;
        spots.push({ x: p.x, z: p.z, yaw: p.yaw + Math.PI / 2 });
      }
    }
    builder.walkMilitiaGround(sw.x, sw.y, ne.x, ne.y, (x, z, occupied) => {
      if (occupied) return;
      const col = Math.round(x / 16);
      const row = Math.round(z / 16);
      if (col % 8 || row % 8) return;
      if ((col + row) % 16) return;
      if (blocked(x, z)) return;
      spots.push({ x, z, yaw: (col % 2 ? 0 : Math.PI / 2) });
    });

    const placed: THREE.Vector3[] = [];
    const yaws: number[] = [];
    for (const p of spots) {
      const at = drape(p.x, p.z);
      if (!at) continue;
      placed.push(at);
      yaws.push(p.yaw);
    }
    if (!placed.length) return 0;
    const mesh = new THREE.InstancedMesh(
      truckGeometry(),
      new THREE.MeshLambertMaterial({ color: TRUCK }),
      placed.length,
    );
    mesh.name = "militia-vehicles";
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const dummy = this.dummy;
    for (let i = 0; i < placed.length; i++) {
      dummy.position.copy(placed[i]);
      dummy.rotation.set(0, yaws[i], 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    this.group.add(mesh);
    return placed.length;
  }

  private markShips(harbour: HarbourTraffic | null, drape: DrapeFn): number {
    if (!harbour) return 0;
    let n = 0;
    for (const ship of harbour.navalShips()) {
      const p = ship.obj.position;
      if (!inPortseaXZ(p.x, p.z)) continue;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(6.5, 8.2, 28),
        new THREE.MeshBasicMaterial({
          color: COLOUR,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      const at = drape(p.x, p.z);
      ring.position.set(p.x, (at?.y ?? p.y) + 0.35, p.z);
      ring.name = "militia-ship";
      ring.renderOrder = 8;
      ring.visible = false;
      ship.obj.parent?.add(ring);
      this.marks.push(ring);
      n += 1;
    }
    return n;
  }
}
