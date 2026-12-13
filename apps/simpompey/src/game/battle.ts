import * as THREE from "three";
import { osmLocal } from "./geo";
import { personGeometry, truckGeometry } from "./militia";
import type { RuinHit } from "./builder";
import type { DroneWave } from "./defence";
import type { TownView } from "./views";

const US_PAINT = [0x4d5c32, 0x3a4a28, 0x2c3d55, 0x6b6a38];
const FOE_PAINT = [0x6b2a22, 0x4a241c, 0x7a3a28, 0x3d1c18];
const US_TRUCK = 0x3f4a2e;
const FOE_TRUCK = 0x5a2e22;
const BOAT = 0x4a3a28;
const WATER_Y = 0.42;
const FIRST_RAID_DAY = 4;

export type RaidOutcome = "hold" | "scar" | "break";

export type Faction = {
  id: "gosport" | "cosham" | "hayling";
  name: string;
  from: string;
  where: string;
  viewId: string;
  view: TownView;
  spawnLat: number;
  spawnLon: number;
  hitLat: number;
  hitLon: number;
  musterLat: number;
  musterLon: number;
  water: boolean;
  jams: boolean;
  call: string[];
  clash: string[];
};

export type RaidReport = {
  faction: Faction;
  outcome: RaidOutcome;
  foe: number;
  committed: number;
  lost: number;
  foeLeft: number;
  wrecked: number;
  morale: number;
  purse: number;
  title: string;
  body: string;
};

type WreckFn = (x: number, z: number, radius: number, limit: number) => RuinHit[];

type DrapeFn = (x: number, z: number, water: boolean) => THREE.Vector3 | null;

type Unit = {
  side: "us" | "them";
  role: "foot" | "truck" | "boat";
  origin: THREE.Vector3;
  goal: THREE.Vector3;
  pos: THREE.Vector3;
  yaw: number;
  speed: number;
  delay: number;
  alive: boolean;
  die: number;
  index: number;
  lift: number;
};

type Hud = {
  root: HTMLElement;
  title: HTMLElement;
  lede: HTMLElement;
  foe: HTMLElement;
  us: HTMLElement;
  foeFill: HTMLElement;
  usFill: HTMLElement;
  log: HTMLElement;
  stand: HTMLButtonElement;
};

export const NEAREST_FACTIONS: Faction[] = [
  {
    id: "gosport",
    name: "Gosport lot",
    from: "Picket, The Hard",
    where: "The Hard",
    viewId: "hard",
    view: {
      id: "hard-raid",
      name: "The Hard",
      lat: 50.7968,
      lon: -1.1082,
      dist: 155,
      height: 42,
      from: 108,
      look: 4,
    },
    spawnLat: 50.796,
    spawnLon: -1.1134,
    hitLat: 50.7968,
    hitLon: -1.1084,
    musterLat: 50.7994,
    musterLon: -1.1088,
    water: true,
    jams: true,
    call: [
      "Boats off Gosport. They're coming over the harbour.",
      "Picket at the Hard's got eyes on them.",
      "Militia rolling down Queen Street.",
    ],
    clash: [
      "They're trying the pontoon, mush.",
      "Hold the slip. Don't let them up.",
      "They're putting the front through.",
      "Trucks from the Dockyard — get in behind.",
    ],
  },
  {
    id: "cosham",
    name: "Mainland cut",
    from: "Hilsea Lines",
    where: "Portsbridge",
    viewId: "portsbridge",
    view: {
      id: "portsbridge-raid",
      name: "Portsbridge",
      lat: 50.8368,
      lon: -1.0782,
      dist: 170,
      height: 48,
      from: 178,
      look: 3,
    },
    spawnLat: 50.8416,
    spawnLon: -1.078,
    hitLat: 50.837,
    hitLon: -1.0782,
    musterLat: 50.8324,
    musterLon: -1.0784,
    water: false,
    jams: false,
    call: [
      "Movement on the mainland cut.",
      "Hilsea picket's calling it in.",
      "They're on the old road from Cosham.",
    ],
    clash: [
      "Don't let them on the island.",
      "They're through the first houses.",
      "Trucks from the Lines. Get up there.",
      "Hold Portsbridge. That's the lot.",
    ],
  },
];

export const HAYLING_RAID: Faction = {
  id: "hayling",
  name: "Hayling lot",
  from: "Picket, Eastney",
  where: "Langstone",
  viewId: "langstone",
  view: {
    id: "langstone-raid",
    name: "Langstone",
    lat: 50.8212,
    lon: -1.041,
    dist: 180,
    height: 46,
    from: 98,
    look: 3,
  },
  spawnLat: 50.8228,
  spawnLon: -1.0316,
  hitLat: 50.8208,
  hitLon: -1.0484,
  musterLat: 50.7894,
  musterLon: -1.0388,
  water: true,
  jams: false,
  call: [
    "Boats off Hayling. They're coming over Langstone.",
    "Eastney picket's got eyes on them.",
    "Thin lot, but they're wet and coming in.",
  ],
  clash: [
    "Hold the harbour wall.",
    "Don't let them up the slip.",
    "They're through the first boats.",
    "Get the trucks off Eastney.",
  ],
};

export function firstRaidDay() {
  return FIRST_RAID_DAY;
}

export function followingRaidDay(day: number) {
  return day + 5 + (day % 3);
}

export function raidStrength(day: number, militia: number, droneCover = 0, quality = 0) {
  const foe = Math.round(72 + day * 9 + (day % 5) * 4);
  const body = Math.max(0, Math.min(militia, Math.round(foe * 1.45 + 55)));
  const committed = Math.round(body * (1 + quality / 140)) + Math.round(droneCover);
  return { foe, committed };
}

function boatGeometry(): THREE.BufferGeometry {
  const hull = new THREE.BoxGeometry(1.5, 0.42, 4.1);
  hull.translate(0, 0.28, 0);
  return hull;
}

function latLon(lat: number, lon: number) {
  const p = osmLocal(lat, lon);
  return new THREE.Vector3(p.x, 0, p.y);
}

function spreadPoint(
  origin: THREE.Vector3,
  toward: THREE.Vector3,
  i: number,
  cols: number,
  gap: number,
  depth: number,
) {
  const dx = toward.x - origin.x;
  const dz = toward.z - origin.z;
  const len = Math.hypot(dx, dz) || 1;
  const fx = dx / len;
  const fz = dz / len;
  const px = -fz;
  const pz = fx;
  const col = (i % cols) - (cols - 1) / 2;
  const row = Math.floor(i / cols);
  return new THREE.Vector3(
    origin.x + fx * row * depth + px * col * gap,
    origin.y,
    origin.z + fz * row * depth + pz * col * gap,
  );
}

function pickHud(): Hud | null {
  const root = document.getElementById("battle");
  const title = document.getElementById("battle-title");
  const lede = document.getElementById("battle-lede");
  const foe = document.getElementById("battle-foe");
  const us = document.getElementById("battle-us");
  const foeFill = document.getElementById("battle-foe-fill");
  const usFill = document.getElementById("battle-us-fill");
  const log = document.getElementById("battle-log");
  const stand = document.getElementById("battle-stand") as HTMLButtonElement | null;
  if (!root || !title || !lede || !foe || !us || !foeFill || !usFill || !log || !stand) return null;
  return { root, title, lede, foe, us, foeFill, usFill, log, stand };
}

export class RaidBattle {
  group = new THREE.Group();
  active = false;
  resolved = false;
  report: RaidReport | null = null;
  onStand: (() => void) | null = null;

  private mapScene: THREE.Object3D | null = null;
  private drape: DrapeFn | null = null;
  private faction: Faction | null = null;
  private hud = pickHud();
  private dummy = new THREE.Object3D();
  private colors = new THREE.Color();
  private usPeople: THREE.InstancedMesh | null = null;
  private foePeople: THREE.InstancedMesh | null = null;
  private usTrucks: THREE.InstancedMesh | null = null;
  private foeTrucks: THREE.InstancedMesh | null = null;
  private boats: THREE.InstancedMesh | null = null;
  private ring: THREE.Mesh | null = null;
  private usUnits: Unit[] = [];
  private foeUnits: Unit[] = [];
  private usHp = 0;
  private foeHp = 0;
  private usMax = 1;
  private foeMax = 1;
  private elapsed = 0;
  private logAt = 0;
  private logIndex = 0;
  private clashAt = 7.2;
  private approach = true;
  private standBound = false;
  private wreck: WreckFn | null = null;
  private wrecked: RuinHit[] = [];
  private wreckAcc = 0;
  private drones: DroneWave | null = null;
  private airDrones: THREE.InstancedMesh | null = null;
  private landDrones: THREE.InstancedMesh | null = null;
  private seaDrones: THREE.InstancedMesh | null = null;
  private droneUnits: Unit[] = [];
  private airUnits: Unit[] = [];
  private landUnits: Unit[] = [];
  private seaUnits: Unit[] = [];
  private puffs: Array<{ mesh: THREE.Mesh; age: number }> = [];
  private smokeGeo = new THREE.SphereGeometry(2.1, 8, 6);
  private smokeMat = new THREE.MeshBasicMaterial({
    color: 0x6a5a52,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });

  constructor() {
    this.group.name = "raid";
    this.bindHud();
  }

  private bindHud() {
    const hud = this.hud ?? pickHud();
    if (!hud) return;
    this.hud = hud;
    if (this.standBound) return;
    hud.stand.addEventListener("click", () => this.onStand?.());
    this.standBound = true;
  }

  begin(
    mapScene: THREE.Object3D,
    sampleGround: (x: number, z: number) => number | null,
    faction: Faction,
    day: number,
    militia: number,
    wreck: WreckFn | null = null,
    drones: DroneWave | null = null,
    quality = 0,
  ) {
    this.clear();
    this.mapScene = mapScene;
    this.faction = faction;
    this.wreck = wreck;
    this.drones = drones;
    this.active = true;
    this.resolved = false;
    this.report = null;
    this.elapsed = 0;
    this.logAt = 0;
    this.logIndex = 0;
    this.approach = true;
    this.wrecked = [];
    this.wreckAcc = 0;
    const { foe, committed } = raidStrength(day, militia, drones?.cover ?? 0, quality);
    this.foeHp = foe;
    this.usHp = Math.max(1, committed);
    this.foeMax = Math.max(1, foe);
    this.usMax = Math.max(1, committed);
    this.drape = (x, z, water) => {
      const probe = new THREE.Vector3(x, 40, z);
      mapScene.localToWorld(probe);
      const ground = sampleGround(probe.x, probe.z);
      const y = ground === null || ground < WATER_Y ? (water ? WATER_Y : null) : ground;
      if (y === null) return null;
      const at = new THREE.Vector3(probe.x, y, probe.z);
      mapScene.worldToLocal(at);
      return at;
    };
    this.spawnField(faction, committed, foe);
    mapScene.add(this.group);
    this.bindHud();
    this.showHud(faction, committed, foe);
  }

  update(dt: number) {
    if (!this.active) return;
    this.elapsed += dt;
    if (this.ring) {
      const pulse = 0.55 + Math.sin(this.elapsed * 4.2) * 0.28;
      const mat = this.ring.material as THREE.MeshBasicMaterial;
      mat.opacity = pulse;
      this.ring.scale.setScalar(1 + Math.sin(this.elapsed * 2.4) * 0.06);
    }
    if (!this.resolved) this.tickFight(dt);
    this.march(this.foeUnits, dt);
    this.march(this.usUnits, dt);
    this.march(this.droneUnits, dt);
    this.tickPuffs(dt);
    this.writeMeshes();
    this.syncHud();
    this.tickLog();
  }

  standDown() {
    this.clear();
    this.active = false;
    this.resolved = false;
    this.report = null;
    if (this.hud) {
      this.hud.root.hidden = true;
      this.hud.stand.hidden = true;
    }
    document.body.classList.remove("is-battle");
  }

  private spawnField(faction: Faction, committed: number, foe: number) {
    const spawn = latLon(faction.spawnLat, faction.spawnLon);
    const hit = latLon(faction.hitLat, faction.hitLon);
    const muster = latLon(faction.musterLat, faction.musterLon);
    const hold = hit.clone().lerp(muster, 0.18);
    const at = this.drape?.(hit.x, hit.z, true);
    if (at) this.addRing(at);

    const foeFoot = Math.max(22, Math.min(52, Math.round(foe / 3.2)));
    const usFoot = Math.max(28, Math.min(64, Math.round(committed / 4.1)));
    const foeTrucksN = faction.water ? 0 : Math.max(2, Math.min(5, Math.round(foeFoot / 14)));
    const usTrucksN = Math.max(2, Math.min(6, Math.round(usFoot / 12)));
    const boatsN = faction.water ? Math.max(4, Math.min(8, Math.round(foeFoot / 8))) : 0;

    this.foeUnits = this.makeSide("them", spawn, hit, foeFoot, foeTrucksN, boatsN, 22, 34);
    this.usUnits = this.makeSide("us", muster, hold, usFoot, usTrucksN, 0, 20, 32);
    this.usPeople = this.makePeople(this.usUnits, US_PAINT);
    this.foePeople = this.makePeople(this.foeUnits, FOE_PAINT);
    this.usTrucks = this.makeTrucks(this.usUnits, US_TRUCK);
    this.foeTrucks = this.makeTrucks(this.foeUnits, FOE_TRUCK);
    this.boats = this.makeBoats(this.foeUnits);
    this.spawnDrones(muster, hold, hit, spawn, faction.water);
    const dist = Math.hypot(hit.x - spawn.x, hit.z - spawn.z);
    this.clashAt = THREE.MathUtils.clamp(dist / 28, 5.5, 9.5);
  }

  private spawnDrones(
    muster: THREE.Vector3,
    hold: THREE.Vector3,
    hit: THREE.Vector3,
    spawn: THREE.Vector3,
    water: boolean,
  ) {
    const wave = this.drones;
    if (!wave) return;
    const jam = wave.jammed;
    this.droneUnits = [];
    this.airUnits = [];
    this.landUnits = [];
    this.seaUnits = [];
    const pack = (
      radio: number,
      total: number,
      cap: number,
      from: THREE.Vector3,
      to: THREE.Vector3,
      minSpeed: number,
      maxSpeed: number,
      air: boolean,
      wet: boolean,
    ) => {
      const radioN = Math.min(cap, radio);
      const n = Math.min(cap, total);
      if (!n) return [];
      const units = wet
        ? this.makeSide("us", from, to, 0, 0, n, minSpeed, maxSpeed)
        : this.makeSide("us", from, to, n, 0, 0, minSpeed, maxSpeed);
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (air) {
          u.lift = 7.5;
          u.pos.y += 7.5;
          u.goal.y += 7.5;
        }
        if (jam && i < radioN) {
          u.speed *= 0.42;
          u.goal.x += i % 2 ? 22 : -22;
          u.goal.z += 14;
        }
      }
      this.droneUnits.push(...units);
      return units;
    };
    this.airUnits = pack(wave.airRadio, wave.air, 14, muster, hold, 26, 38, true, false);
    this.landUnits = pack(wave.landRadio, wave.land, 10, muster, hold, 16, 24, false, false);
    const seaFrom = water ? spawn.clone().lerp(hit, 0.32) : muster;
    this.seaUnits = pack(wave.seaRadio, wave.sea, 8, seaFrom, hit, 18, 26, false, true);
    if (this.airUnits.length) this.airDrones = this.makeDroneMesh(this.airUnits, 0x8ec8ff, true);
    if (this.landUnits.length) this.landDrones = this.makeDroneMesh(this.landUnits, 0x6b6a38, false);
    if (this.seaUnits.length) this.seaDrones = this.makeDroneMesh(this.seaUnits, 0x3d6b88, false);
  }

  private makeDroneMesh(units: Unit[], color: number, air: boolean) {
    if (!units.length) return null;
    const body = new THREE.BoxGeometry(air ? 0.62 : 0.9, air ? 0.16 : 0.28, air ? 0.62 : 1.2);
    const mesh = new THREE.InstancedMesh(
      body,
      new THREE.MeshLambertMaterial({ color }),
      units.length,
    );
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    for (let i = 0; i < units.length; i++) units[i].index = i;
    this.group.add(mesh);
    return mesh;
  }

  private makeSide(
    side: "us" | "them",
    from: THREE.Vector3,
    to: THREE.Vector3,
    foot: number,
    trucks: number,
    boats: number,
    minSpeed: number,
    maxSpeed: number,
  ): Unit[] {
    const out: Unit[] = [];
    const water = side === "them" && Boolean(this.faction?.water);
    const place = (role: Unit["role"], i: number, cols: number, gap: number, depth: number, delay: number) => {
      const origin = spreadPoint(from, to, i, cols, gap, depth);
      const goal = spreadPoint(to, from, i, cols, gap * 0.85, depth * 0.4);
      const drapedFrom = this.drape?.(origin.x, origin.z, water || role === "boat");
      const drapedTo = this.drape?.(goal.x, goal.z, water || role === "boat");
      const start = drapedFrom ?? origin;
      const end = drapedTo ?? goal;
      const yaw = Math.atan2(end.x - start.x, end.z - start.z);
      out.push({
        side,
        role,
        origin: start.clone(),
        goal: end.clone(),
        pos: start.clone(),
        yaw,
        speed: minSpeed + ((i * 17) % 11) * ((maxSpeed - minSpeed) / 11),
        delay,
        alive: true,
        die: 0,
        index: i,
        lift: 0,
      });
    };
    for (let i = 0; i < foot; i++) place("foot", i, 8, 3.4, 4.2, (i % 9) * 0.18);
    for (let i = 0; i < trucks; i++) place("truck", i, 3, 9, 11, 0.4 + i * 0.35);
    for (let i = 0; i < boats; i++) place("boat", i, 4, 7.5, 8, i * 0.22);
    return out;
  }

  private makePeople(units: Unit[], paint: number[]) {
    const foot = units.filter((u) => u.role === "foot");
    if (!foot.length) return null;
    const mesh = new THREE.InstancedMesh(
      personGeometry(),
      new THREE.MeshLambertMaterial({ vertexColors: false }),
      foot.length,
    );
    mesh.name = units[0]?.side === "us" ? "raid-us" : "raid-foe";
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    for (let i = 0; i < foot.length; i++) {
      foot[i].index = i;
      mesh.setColorAt(i, this.colors.setHex(paint[i % paint.length]));
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
    return mesh;
  }

  private makeTrucks(units: Unit[], color: number) {
    const trucks = units.filter((u) => u.role === "truck");
    if (!trucks.length) return null;
    const mesh = new THREE.InstancedMesh(
      truckGeometry(),
      new THREE.MeshLambertMaterial({ color }),
      trucks.length,
    );
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    for (let i = 0; i < trucks.length; i++) trucks[i].index = i;
    this.group.add(mesh);
    return mesh;
  }

  private makeBoats(units: Unit[]) {
    const boats = units.filter((u) => u.role === "boat");
    if (!boats.length) return null;
    const mesh = new THREE.InstancedMesh(
      boatGeometry(),
      new THREE.MeshLambertMaterial({ color: BOAT }),
      boats.length,
    );
    mesh.frustumCulled = false;
    for (let i = 0; i < boats.length; i++) boats[i].index = i;
    this.group.add(mesh);
    return mesh;
  }

  private addRing(at: THREE.Vector3) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(9, 12.5, 36),
      new THREE.MeshBasicMaterial({
        color: 0xff5a3a,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(at);
    ring.position.y += 0.4;
    ring.renderOrder = 9;
    this.ring = ring;
    this.group.add(ring);
  }

  private tickFight(dt: number) {
    if (this.elapsed < this.clashAt) return;
    this.approach = false;
    const pressure = this.usMax / this.foeMax;
    const usDps = this.foeMax * (0.075 + 0.055 * Math.min(2.1, pressure));
    const foeDps = this.usMax * (0.048 + 0.04 / Math.max(0.45, pressure));
    this.foeHp = Math.max(0, this.foeHp - usDps * dt);
    this.usHp = Math.max(0, this.usHp - foeDps * dt);
    this.syncDeaths(this.foeUnits, this.foeHp / this.foeMax);
    this.syncDeaths(this.usUnits, this.usHp / this.usMax);
    const hold = this.usHp / this.usMax;
    const pace = hold > 0.7 ? 2.8 : hold > 0.4 ? 1.7 : 1.15;
    this.wreckAcc += dt;
    const wait = this.wrecked.length === 0 ? 0.55 : pace;
    if (this.elapsed > this.clashAt + 0.45 && this.wreckAcc >= wait && this.wrecked.length < 8) {
      this.wreckAcc = 0;
      this.tryWreck(42, 1);
    }
    if (this.foeHp <= 0 || this.usHp <= 0 || this.elapsed > this.clashAt + 12) this.resolve();
  }

  private tryWreck(radius: number, limit: number) {
    if (!this.wreck) return;
    const live = this.foeUnits.filter((u) => u.alive && u.role === "foot");
    const u = live[Math.floor(this.elapsed * 5) % Math.max(1, live.length)] ?? this.foeUnits[0];
    const spots: Array<{ x: number; z: number }> = [];
    if (u) spots.push(u.pos);
    if (this.faction) {
      const hit = latLon(this.faction.hitLat, this.faction.hitLon);
      spots.push(hit);
    }
    let hits: RuinHit[] = [];
    for (const spot of spots) {
      hits = this.wreck(spot.x, spot.z, radius, limit);
      if (hits.length) break;
    }
    for (const hit of hits) {
      this.wrecked.push(hit);
      this.puffAt(hit.x, hit.z);
      this.pushLog(
        hit.name === "a building"
          ? "They're putting a building through."
          : `They're through ${hit.name}.`,
      );
    }
  }

  private puffAt(x: number, z: number) {
    const at = this.drape?.(x, z, false);
    const mat = this.smokeMat.clone();
    const mesh = new THREE.Mesh(this.smokeGeo, mat);
    mesh.position.copy(at ?? new THREE.Vector3(x, 1.2, z));
    mesh.position.y += 1.4;
    mesh.renderOrder = 10;
    this.group.add(mesh);
    this.puffs.push({ mesh, age: 0 });
  }

  private tickPuffs(dt: number) {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const puff = this.puffs[i];
      puff.age += dt;
      puff.mesh.position.y += dt * 2.4;
      const t = Math.min(1, puff.age / 2.3);
      puff.mesh.scale.setScalar(1 + t * 1.8);
      const mat = puff.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.42 * (1 - t);
      if (t >= 1) {
        puff.mesh.removeFromParent();
        mat.dispose();
        this.puffs.splice(i, 1);
      }
    }
  }

  private syncDeaths(units: Unit[], remain: number) {
    const foot = units.filter((u) => u.role === "foot");
    const keep = Math.max(0, Math.round(foot.length * remain));
    let live = 0;
    for (const u of foot) {
      if (!u.alive) continue;
      live += 1;
      if (live > keep) u.alive = false;
    }
  }

  private march(units: Unit[], dt: number) {
    for (const u of units) {
      if (!u.alive) {
        u.die = Math.min(1, u.die + dt * 2.4);
        u.pos.y -= dt * 1.1;
        continue;
      }
      if (u.delay > 0) {
        u.delay -= dt;
        continue;
      }
      const dest = this.resolved ? this.fleeGoal(u) : u.goal;
      const dx = dest.x - u.pos.x;
      const dz = dest.z - u.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.4) {
        const step = u.speed * dt * (this.approach ? 1 : 0.55);
        const t = Math.min(1, step / dist);
        u.pos.x += dx * t;
        u.pos.z += dz * t;
        u.yaw = Math.atan2(dx, dz);
      } else if (!this.resolved) {
        u.pos.x += Math.sin(this.elapsed * 9 + u.index) * dt * 1.4;
        u.pos.z += Math.cos(this.elapsed * 8 + u.index * 1.7) * dt * 1.4;
      }
      const wet = u.role === "boat" || (u.side === "them" && Boolean(this.faction?.water) && this.approach);
      const draped = this.drape?.(u.pos.x, u.pos.z, wet);
      if (draped) u.pos.y = draped.y + u.lift;
    }
  }

  private fleeGoal(u: Unit) {
    return u.side === "them" && this.report?.outcome !== "break" ? u.origin : u.goal;
  }

  private writeMeshes() {
    this.writeRole(this.usPeople, this.usUnits, "foot", 1);
    this.writeRole(this.foePeople, this.foeUnits, "foot", 1);
    this.writeRole(this.usTrucks, this.usUnits, "truck", 1);
    this.writeRole(this.foeTrucks, this.foeUnits, "truck", 1);
    this.writeRole(this.boats, this.foeUnits, "boat", 1);
    if (this.airDrones) {
      for (const u of this.airUnits) {
        if (u.alive) u.pos.y += Math.sin(this.elapsed * 3.2 + u.index) * 0.35;
      }
      this.writeRole(this.airDrones, this.airUnits, "foot", 1);
    }
    if (this.landDrones) this.writeRole(this.landDrones, this.landUnits, "foot", 1);
    if (this.seaDrones) this.writeRole(this.seaDrones, this.seaUnits, "boat", 1);
  }

  private writeRole(mesh: THREE.InstancedMesh | null, units: Unit[], role: Unit["role"], scale: number) {
    if (!mesh) return;
    const dummy = this.dummy;
    let i = 0;
    for (const u of units) {
      if (u.role !== role) continue;
      const s = u.alive ? scale : Math.max(0, 1 - u.die);
      dummy.position.copy(u.pos);
      dummy.rotation.set(0, u.yaw, 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      i += 1;
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  private resolve() {
    if (this.resolved || !this.faction) return;
    this.resolved = true;
    const faction = this.faction;
    const pressure = this.usMax / this.foeMax;
    const outcome: RaidOutcome = this.usHp <= 0 && this.foeHp > this.usHp
      ? "break"
      : pressure >= 1.15 && this.foeHp <= this.usHp * 0.55
        ? "hold"
        : "scar";
    if (outcome === "break") this.tryWreck(52, 3);
    else if (outcome === "scar") this.tryWreck(40, 1);
    const wrecked = this.wrecked.length;
    const lostFrac = outcome === "hold" ? 0.03 : outcome === "scar" ? 0.1 : 0.22;
    const lost = Math.max(4, Math.round(this.usMax * lostFrac));
    const morale = (outcome === "hold" ? 3 : outcome === "scar" ? -1 : -8) - (wrecked >= 5 ? 3 : wrecked >= 2 ? 1 : 0);
    const purse =
      (outcome === "break" ? 420_000 + Math.round(this.foeMax * 900) : outcome === "scar" ? 80_000 : 0)
      + wrecked * 55_000;
    const wreckBit = wrecked
      ? wrecked === 1
        ? " One building copped it."
        : ` ${wrecked} buildings copped it.`
      : "";
    const title =
      outcome === "hold"
        ? `${faction.where} held`
        : outcome === "scar"
          ? `${faction.name} beaten back`
          : `${faction.where} copped it`;
    const body =
      outcome === "hold"
        ? `${faction.name} came in at ${faction.where}. Militia held the line. ${lost.toLocaleString("en-GB")} down.${wreckBit} Sweet as nut, mush.`
        : outcome === "scar"
          ? `${faction.name} got onto ${faction.where} and the militia shoved them back. ${lost.toLocaleString("en-GB")} copped it.${wreckBit} The island held.`
          : `${faction.name} broke the picket at ${faction.where}. ${lost.toLocaleString("en-GB")} militia down and the front's a mess.${wreckBit} Get people off it.`;
    this.report = {
      faction,
      outcome,
      foe: this.foeMax,
      committed: this.usMax,
      lost,
      foeLeft: Math.round(this.foeHp),
      wrecked,
      morale,
      purse,
      title,
      body,
    };
    if (this.hud) {
      this.hud.stand.hidden = false;
      this.hud.stand.focus();
    }
    this.pushLog(
      outcome === "hold"
        ? wrecked
          ? `Held. Front's chewed, but they're turning back.`
          : `Held. ${faction.name} turning back.`
        : outcome === "scar"
          ? `They're falling back. We copped a few.`
          : `Picket's gone. Buildings down. Get off the front.`,
    );
  }

  private showHud(faction: Faction, committed: number, foe: number) {
    const hud = this.hud ?? pickHud();
    this.hud = hud;
    if (!hud) return;
    hud.root.hidden = false;
    hud.stand.hidden = true;
    hud.title.textContent = `${faction.name} at ${faction.where}`;
    const wave = this.drones;
    const birds = wave ? wave.air + wave.land + wave.sea : 0;
    const jam = wave?.jammed && (wave.radio ?? 0) > 0;
    hud.lede.textContent = jam
      ? `They're jamming the radio. ${birds ? "Fibre and memory still up." : "Militia on the ground."}`
      : faction.water
        ? `Raid over the harbour. Militia answering from the Dockyard.${birds ? ` ${birds} birds out.` : ""}`
        : `Raid from the mainland. Militia answering from the Lines.${birds ? ` ${birds} birds out.` : ""}`;
    hud.foe.textContent = foe.toLocaleString("en-GB");
    hud.us.textContent = committed.toLocaleString("en-GB");
    hud.foeFill.style.width = "100%";
    hud.usFill.style.width = "100%";
    hud.log.textContent = faction.call[0] ?? "Raid on the island.";
    document.body.classList.add("is-battle");
  }

  private syncHud() {
    if (!this.hud) return;
    const foe = Math.round(this.foeHp);
    const us = Math.round(this.usHp);
    this.hud.foe.textContent = foe.toLocaleString("en-GB");
    this.hud.us.textContent = us.toLocaleString("en-GB");
    this.hud.foeFill.style.width = `${(this.foeHp / this.foeMax) * 100}%`;
    this.hud.usFill.style.width = `${(this.usHp / this.usMax) * 100}%`;
  }

  private tickLog() {
    if (this.resolved || !this.faction) return;
    const jamLine =
      this.drones?.jammed && (this.drones.radio ?? 0) > 0 && this.elapsed >= this.clashAt
        ? ["They're jamming. Radio birds are falling.", "Fibre and memory still answering."]
        : [];
    const lines =
      this.elapsed < this.clashAt
        ? this.faction.call
        : jamLine.length
          ? [...this.faction.clash, ...jamLine]
          : this.faction.clash;
    const every = this.elapsed < this.clashAt ? 2.4 : 2.8;
    if (this.elapsed - this.logAt < every) return;
    this.logAt = this.elapsed;
    this.logIndex += 1;
    const line = lines[this.logIndex % lines.length];
    if (line) this.pushLog(line);
  }

  private pushLog(line: string) {
    if (this.hud) this.hud.log.textContent = line;
  }

  private clear() {
    for (const puff of this.puffs) {
      puff.mesh.removeFromParent();
      (puff.mesh.material as THREE.Material).dispose();
    }
    this.puffs = [];
    if (this.group.parent) this.group.parent.remove(this.group);
    const drop = [...this.group.children];
    for (const child of drop) {
      this.group.remove(child);
      const mesh = child as THREE.Mesh;
      if (mesh.geometry && mesh.geometry !== this.smokeGeo) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat && mat !== this.smokeMat) mat.dispose();
    }
    this.usPeople = null;
    this.foePeople = null;
    this.usTrucks = null;
    this.foeTrucks = null;
    this.boats = null;
    this.ring = null;
    this.usUnits = [];
    this.foeUnits = [];
    this.droneUnits = [];
    this.airUnits = [];
    this.landUnits = [];
    this.seaUnits = [];
    this.airDrones = null;
    this.landDrones = null;
    this.seaDrones = null;
    this.drones = null;
    this.wrecked = [];
    this.wreck = null;
  }
}
