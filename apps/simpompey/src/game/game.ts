import * as THREE from "three";
import { captureError, startReplay, track } from "@easeupmush/shared/telemetry";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";
import { Motor } from "./car";
import { addVegetation } from "./vegetation";
import { HarbourTraffic } from "./ships";
import { RailTraffic } from "./trains";
import { addHorizon } from "./horizon";
import { addShore } from "./shore";
import { addSeaForts } from "./forts";
import { addHarbourKit } from "./harbour";
import { addPowerKit } from "./power";
import { addBarrierKit } from "./barriers";
import { addFurnitureKit } from "./furniture";
import { addPlaces } from "./places";
import { TOWN_VIEWS, type TownView } from "./views";
import { CityBuilder, EMPTY_GROUNDS, moraleMood, type BuilderTool } from "./builder";
import { MilitiaForce } from "./militia";
import {
  osmLocal,
  inPortsea,
  PORTSEA_SOUTH,
  PORTSEA_WEST,
  PORTSEA_NORTH,
  PORTSEA_EAST,
  PORTSEA_CENTER_LAT,
  PORTSEA_CENTER_LON,
} from "./geo";
import { DATA_SOURCES, sourceRow, type SourceUse } from "./sources";
import { RoadTraffic } from "./traffic";
import { MayorInbox } from "./inbox";
import {
  RaidBattle,
  firstRaidDay,
  followingRaidDay,
} from "./battle";
import { DefenceTree } from "./defence";
import { SortieBoard, WEIGHTS, type StrikeId, type StrikeWeight } from "./sortie";
import { CovertBoard, type CovertId, type CovertOp } from "./covert";
import { TrainingBoard, type CourseId } from "./training";
import { DiplomacyBoard, type DiploAct, type DiploReport, type NeighbourId } from "./diplomacy";

const TERRAIN_RANGE_CHUNK = 16 * 1024 * 1024;
const BARRIER_VIEW = 340;
const BARRIER_REACH = 170;
const SHADOW_MAP = 2048;
const SHADOW_EXTENT_MIN = 320;
const SHADOW_EXTENT_MAX = 720;
const MINIMAP_RADIUS = 150;
/** Close-in drag covers about this many metres per screen-height, not the tiny orbit radius. */
const NAV_PAN_REF = 520;
const NAV_PAN_SPEED = 1.55;
const NAV_ZOOM_SPEED = 1.55;
const NAV_ZOOM_REF = 180;
const NAV_FLY_MIN = 140;
const NAV_ORBIT_PAN = 2;
const NAV_ORBIT_TOUCH_PAN = 4;
const NAV_ORBIT_TOUCH_DOLLY_PAN = 5;
const CAM_CLEAR = 18;
const CAM_MIN_DIST = 18;
const CAM_MAX_TILT = Math.PI * 0.46;
const START_MONEY = 50_000_000;
const DAY_SECONDS = 8;

type OrbitNav = OrbitControls & {
  _state: number;
  _pan: (deltaX: number, deltaY: number) => void;
  _panStart: THREE.Vector2;
  _panEnd: THREE.Vector2;
  _panOffset: THREE.Vector3;
};

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

type MapLabel = {
  kind: "road" | "building" | "area";
  name: string;
  x: number;
  y: number;
  z: number;
};

type MapFilters = {
  buildings: boolean;
  roads: boolean;
  rails: boolean;
  trains: boolean;
  vegetation: boolean;
  ships: boolean;
  power: boolean;
  militia: boolean;
  roadLabels: boolean;
  buildingLabels: boolean;
  areaLabels: boolean;
};

type RibbonEnd = {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  lx: number;
  ly: number;
  lz: number;
  rx: number;
  ry: number;
  rz: number;
};

function ribbonKey(x: number, z: number, cell: number) {
  return `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
}

function collectRibbonEnds(pos: THREE.BufferAttribute): RibbonEnd[] {
  if (pos.count < 4 || pos.count % 2 !== 0) return [];
  const ends: RibbonEnd[] = [];
  let start = 0;
  const mid = (i: number) => ({
    x: (pos.getX(i) + pos.getX(i + 1)) * 0.5,
    y: (pos.getY(i) + pos.getY(i + 1)) * 0.5,
    z: (pos.getZ(i) + pos.getZ(i + 1)) * 0.5,
  });
  const pushEnd = (a: number, b: number, outward: 1 | -1) => {
    const pa = mid(a);
    const pb = mid(b);
    let tx = (pb.x - pa.x) * outward;
    let tz = (pb.z - pa.z) * outward;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    const i = outward === 1 ? b : a;
    ends.push({
      x: outward === 1 ? pb.x : pa.x,
      y: outward === 1 ? pb.y : pa.y,
      z: outward === 1 ? pb.z : pa.z,
      tx,
      tz,
      lx: pos.getX(i),
      ly: pos.getY(i),
      lz: pos.getZ(i),
      rx: pos.getX(i + 1),
      ry: pos.getY(i + 1),
      rz: pos.getZ(i + 1),
    });
  };
  for (let i = 2; i < pos.count; i += 2) {
    const a = mid(i - 2);
    const b = mid(i);
    if (Math.hypot(b.x - a.x, b.z - a.z) > 12) {
      if (i - start >= 4) {
        pushEnd(start, start + 2, -1);
        pushEnd(i - 4, i - 2, 1);
      }
      start = i;
    }
  }
  if (pos.count - start >= 4) {
    pushEnd(start, start + 2, -1);
    pushEnd(pos.count - 4, pos.count - 2, 1);
  }
  return ends;
}

function fillRibbonGaps(mesh: THREE.Mesh, maxGap: number) {
  const geo = mesh.geometry;
  const pos = geo.getAttribute("position");
  const oldIdx = geo.getIndex();
  if (!pos || !oldIdx || pos.count < 4) return;
  const ends = collectRibbonEnds(pos as THREE.BufferAttribute);
  if (ends.length < 2) return;
  const cell = 8;
  const bins = new Map<string, number[]>();
  ends.forEach((e, i) => {
    const k = ribbonKey(e.x, e.z, cell);
    const bin = bins.get(k);
    if (bin) bin.push(i);
    else bins.set(k, [i]);
  });
  const used = new Set<number>();
  const extra: number[] = [];
  const ring = Math.ceil(maxGap / cell);
  for (let i = 0; i < ends.length; i++) {
    if (used.has(i)) continue;
    const a = ends[i];
    const cx = Math.floor(a.x / cell);
    const cz = Math.floor(a.z / cell);
    let best = -1;
    let bestD = maxGap;
    for (let dz = -ring; dz <= ring; dz++) {
      for (let dx = -ring; dx <= ring; dx++) {
        const bin = bins.get(`${cx + dx},${cz + dz}`);
        if (!bin) continue;
        for (const j of bin) {
          if (j === i || used.has(j)) continue;
          const b = ends[j];
          const lx = b.x - a.x;
          const lz = b.z - a.z;
          const d = Math.hypot(lx, lz);
          if (d < 0.35 || d > bestD) continue;
          const inv = 1 / d;
          const nx = lx * inv;
          const nz = lz * inv;
          if (a.tx * nx + a.tz * nz < 0.55) continue;
          if (b.tx * -nx + b.tz * -nz < 0.55) continue;
          best = j;
          bestD = d;
        }
      }
    }
    if (best < 0) continue;
    used.add(i);
    used.add(best);
    const b = ends[best];
    const aToBL = Math.hypot(a.lx - b.lx, a.lz - b.lz);
    const aToBR = Math.hypot(a.lx - b.rx, a.lz - b.rz);
    const swap = aToBR < aToBL;
    extra.push(a.lx, a.ly, a.lz, a.rx, a.ry, a.rz);
    if (swap) extra.push(b.rx, b.ry, b.rz, b.lx, b.ly, b.lz);
    else extra.push(b.lx, b.ly, b.lz, b.rx, b.ry, b.rz);
  }
  if (!extra.length) return;
  const src = pos.array as Float32Array;
  const next = new Float32Array(src.length + extra.length);
  next.set(src);
  next.set(extra, src.length);
  const base = pos.count;
  const gapN = extra.length / 12;
  const extraIdx: number[] = [];
  for (let g = 0; g < gapN; g++) {
    const o = base + g * 4;
    extraIdx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
  }
  const idxCount = (oldIdx?.count ?? 0) + extraIdx.length;
  const idx = idxCount > 65535 ? new Uint32Array(idxCount) : new Uint16Array(idxCount);
  if (oldIdx) {
    const prev = oldIdx.array;
    for (let i = 0; i < oldIdx.count; i++) idx[i] = prev[i];
    idx.set(extraIdx, oldIdx.count);
  } else {
    for (let i = 0; i < pos.count; i++) idx[i] = i;
    idx.set(extraIdx, pos.count);
  }
  geo.setAttribute("position", new THREE.BufferAttribute(next, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}

function hashMesh(mesh: THREE.Mesh, cell: number) {
  const pos = mesh.geometry.getAttribute("position");
  const bins = new Map<string, number[]>();
  if (!pos) return bins;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = ribbonKey(x, z, cell);
    const bin = bins.get(k);
    if (bin) bin.push(x, y, z);
    else bins.set(k, [x, y, z]);
  }
  return bins;
}

function smoothRibbonY(mesh: THREE.Mesh, radius: number) {
  const pos = mesh.geometry.getAttribute("position");
  if (!pos) return;
  const cell = 8;
  const bins = hashMesh(mesh, cell);
  const ring = Math.ceil(radius / cell);
  const ys = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    let wsum = 0;
    let ysum = 0;
    for (let dz = -ring; dz <= ring; dz++) {
      for (let dx = -ring; dx <= ring; dx++) {
        const bin = bins.get(`${cx + dx},${cz + dz}`);
        if (!bin) continue;
        for (let p = 0; p < bin.length; p += 3) {
          const d = Math.hypot(x - bin[p], z - bin[p + 2]);
          if (d > radius) continue;
          const w = 1 / (1 + d);
          wsum += w;
          ysum += bin[p + 1] * w;
        }
      }
    }
    ys[i] = wsum > 0 ? ysum / wsum : pos.getY(i);
  }
  for (let i = 0; i < pos.count; i++) pos.setY(i, ys[i]);
  pos.needsUpdate = true;
}

function drapeOnMesh(mesh: THREE.Mesh, bed: THREE.Mesh, lift: number) {
  const pos = mesh.geometry.getAttribute("position");
  if (!pos) return;
  const cell = 8;
  const bins = hashMesh(bed, cell);
  const ring = 2;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    let best = Infinity;
    let y = pos.getY(i);
    for (let dz = -ring; dz <= ring; dz++) {
      for (let dx = -ring; dx <= ring; dx++) {
        const bin = bins.get(`${cx + dx},${cz + dz}`);
        if (!bin) continue;
        for (let p = 0; p < bin.length; p += 3) {
          const d = Math.hypot(x - bin[p], z - bin[p + 2]);
          if (d < best) {
            best = d;
            y = bin[p + 1];
          }
        }
      }
    }
    if (best < 8) pos.setY(i, y + lift);
  }
  pos.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
}

export class Game {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private running = false;
  private rafId = 0;
  private clock = new THREE.Clock();
  /** WASD / arrow key state */
  private keys = {
    w: false,
    a: false,
    s: false,
    d: false,
    q: false,
    e: false,
    ArrowUp: false,
    ArrowDown: false,
    ArrowLeft: false,
    ArrowRight: false,
    Shift: false,
    space: false,
  };
  private driving = false;
  private driveHold = new Set<string>();
  private drivePointers = new Map<number, string>();
  private motor: Motor | null = null;
  private driveRay = new THREE.Raycaster();
  private driveFwd = new THREE.Vector3();
  private driveDown = new THREE.Vector3(0, -1, 0);
  private driveOrigin = new THREE.Vector3();
  private groundMeshes: THREE.Object3D[] = [];
  private speedo = document.getElementById("speedo");
  private minimapEl = document.getElementById("minimap");
  private minimapMarker = document.querySelector(".minimap__marker") as HTMLElement | null;
  private miniCam: THREE.OrthographicCamera;
  private miniSize = new THREE.Vector2();
  private driveBtn = document.getElementById("drive-toggle") as HTMLButtonElement | null;
  private aerialBtn = document.getElementById("aerial-toggle") as HTMLButtonElement | null;
  private viewSelect = document.getElementById("view-select") as HTMLSelectElement | null;
  private viewIndex = 0;
  private mapOpen = false;
  private layersOpen = false;
  private peopleOpen = false;
  private defenceOpen = false;
  private offenceOpen = false;
  private diplomacyOpen = false;
  private hintEl = document.querySelector(".map-filters__hint");
  private bootEl = document.getElementById("boot");
  private bootStatus = document.getElementById("boot-status");
  private bootBar = document.getElementById("boot-bar");
  private bootFill = document.getElementById("boot-bar-fill");
  private titleEl = document.getElementById("title");
  private titleFill = document.getElementById("title-bar-fill");
  private titleLoad = document.getElementById("title-load");
  private wantPlay = false;
  private playMode: "explore" | "plan" | null = null;
  private loadReady = false;
  private loadFailed = false;
  private playing = false;
  private paused = false;
  private simDay = 1;
  private simMoney = START_MONEY;
  private simDayAcc = 0;
  private dayEl = document.getElementById("status-day");
  private moneyEl = document.getElementById("status-money");
  private peopleEl = document.getElementById("status-people");
  private militiaEl = document.getElementById("status-militia");
  private moraleEl = document.getElementById("status-morale");
  private peopleMoraleWord = document.getElementById("people-morale-word");
  private peopleMoraleScore = document.getElementById("people-morale-score");
  private peopleMoraleFill = document.getElementById("people-morale-fill");
  private simPeople = 0;
  private simMilitia = 0;
  private simMorale = 0;
  private loopStarted = false;
  private mapHint =
    "Drag to pan · scroll zooms to cursor · right-drag to tilt · double-click to close in · T aerial · [ ] viewpoints · M map · P people · F defence · O offence · N diplomacy · B layers · Space pause · WASD to move · Q/E height";
  private aerialHeight = 8000;
  private driveHint = "WASD to drive · Space brake · Shift boot it · Esc back to the map";
  private mapRoot = new THREE.Group();
  private mapScene: THREE.Object3D | null = null;
  private layerMeshes = new Map<string, THREE.Object3D>();
  private roadDecor: THREE.Object3D[] = [];
  private railDecor: THREE.Object3D[] = [];
  private powerDecor: THREE.Object3D[] = [];
  private barrierChunks: THREE.Object3D[] = [];
  private labelLayer = document.getElementById("labels");
  private labelObjects: Array<{
    kind: MapLabel["kind"];
    rank: number;
    local: THREE.Vector3;
    el: HTMLDivElement;
  }> = [];
  private labelScratch = new THREE.Vector3();
  private camForward = new THREE.Vector3();
  private camRight = new THREE.Vector3();
  private camMove = new THREE.Vector3();
  private camOffset = new THREE.Vector3();
  private camSpherical = new THREE.Spherical();
  private camYUp = new THREE.Vector3(0, 1, 0);
  private camQuat = new THREE.Quaternion();
  private camQuatInv = new THREE.Quaternion();
  private camHold: string | null = null;
  private camHoldAt = 0;
  private camLagFwd = new THREE.Vector3(0, 0, 1);
  private wallHit = new THREE.Vector3();
  private compassRose = document.getElementById("cam-compass");
  /** Mesh +Z is north; mapRoot.scale.z = -1 so world north is -Z. */
  private northWorld = new THREE.Vector3(0, 0, -1);
  private northView = new THREE.Vector3();
  private camBoom = 9.6;
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private pickRay = new THREE.Raycaster();
  private pickNdc = new THREE.Vector2();
  private pickHit = new THREE.Vector3();
  private panFrom = new THREE.Vector3();
  private panNow = new THREE.Vector3();
  private placedLabels: Array<{ x: number; y: number; w: number; h: number }> = [];
  private sun: THREE.DirectionalLight;
  private sunDir = new THREE.Vector3(-0.38, 0.84, 0.4).normalize();
  private sunDisc: THREE.Mesh;
  private buildingChunks: THREE.Mesh[] = [];
  private chunkCenter = new THREE.Vector3();
  private spinnaker: THREE.Object3D | null = null;
  private forts: THREE.Object3D | null = null;
  private vegetation: THREE.Object3D | null = null;
  private groundCover: THREE.Object3D | null = null;
  private harbour: HarbourTraffic | null = null;
  private harbourKit: THREE.Object3D | null = null;
  private powerKit: THREE.Object3D | null = null;
  private barrierKit: THREE.Object3D | null = null;
  private furnitureKit: THREE.Object3D | null = null;
  private landmarks: THREE.Object3D | null = null;
  private trains: RailTraffic | null = null;
  private traffic: RoadTraffic | null = null;
  private inbox = new MayorInbox();
  private defence = new DefenceTree();
  private sorties = new SortieBoard();
  private ops = new CovertBoard();
  private training = new TrainingBoard();
  private diplo = new DiplomacyBoard();
  private raid = new RaidBattle();
  private battling = false;
  private nextRaidDay = firstRaidDay();
  private raidWave = 0;
  private moraleShift = 0;
  private builder: CityBuilder | null = null;
  private militia: MilitiaForce | null = null;
  private lookBounds = new THREE.Box3();
  private lookReady = false;
  private mapSpanX = 0;
  private mapSpanZ = 0;
  private filters: MapFilters = {
    buildings: true,
    roads: true,
    rails: true,
    trains: true,
    vegetation: true,
    ships: true,
    power: true,
    militia: true,
    roadLabels: false,
    buildingLabels: false,
    areaLabels: false,
  };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.setClearColor(0x87a8b4, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;

    this.scene = new THREE.Scene();

    // Camera starts high above the centre of Portsmouth terrain
    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      2,
      80000,
    );
    this.camera.position.set(800, 600, 800);
    this.camera.lookAt(0, 0, 0);

    this.miniCam = new THREE.OrthographicCamera(
      -MINIMAP_RADIUS,
      MINIMAP_RADIUS,
      MINIMAP_RADIUS,
      -MINIMAP_RADIUS,
      4,
      600,
    );
    this.miniCam.up.set(0, 0, -1);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.26;
    this.controls.screenSpacePanning = false;
    this.controls.panSpeed = NAV_PAN_SPEED;
    this.controls.zoomSpeed = NAV_ZOOM_SPEED;
    this.controls.keyPanSpeed = 28;
    this.controls.rotateSpeed = 0.4;
    this.controls.zoomToCursor = true;
    this.controls.minPolarAngle = 0;
    this.controls.maxPolarAngle = CAM_MAX_TILT;
    this.controls.minDistance = CAM_MIN_DIST;
    this.controls.maxDistance = 9000;
    this.controls.target.set(0, 0, 0);
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    this.controls.touches = {
      ONE: THREE.TOUCH.PAN,
      TWO: THREE.TOUCH.DOLLY_ROTATE,
    };
    this.controls.enabled = false;
    this.bindMapPan();
    this.raid.onStand = () => this.endRaid();
    this.defence.board = this.sorties;
    this.defence.ops = this.ops;
    this.defence.training = this.training;
    this.defence.roster = () => this.militia?.count ?? this.simMilitia + this.outCount();
    this.defence.grounds = () => {
      if (!this.builder) return EMPTY_GROUNDS;
      const sw = osmLocal(PORTSEA_SOUTH, PORTSEA_WEST);
      const ne = osmLocal(PORTSEA_NORTH, PORTSEA_EAST);
      return this.builder.groundsInRect(sw.x, sw.y, ne.x, ne.y);
    };
    this.defence.onChange = () => this.syncStatusBar();
    this.defence.bind({
      purse: () => this.simMoney,
      spend: (n) => {
        if (this.simMoney < n) return false;
        this.simMoney -= n;
        this.syncStatusBar();
        return true;
      },
      morale: () => this.simMorale,
      day: () => this.simDay,
      scavenge: (result) => {
        this.moraleShift += result.morale;
        this.refreshCensus();
        this.syncStatusBar();
        if (result.title) {
          this.inbox.pushNotice({
            kind: result.forced || (result.got === 0 && result.morale < 0) ? "complaint" : "briefing",
            day: this.simDay,
            from: result.forced ? "Residents, island-wide" : "Militia, Dockyard",
            title: result.title,
            body: result.body,
          });
        }
      },
      strike: (id, weight) => this.launchStrike(id, weight),
      covert: (id) => this.launchCovert(id),
      train: (id) => this.launchTrain(id),
    });
    this.diplo.wrecks = (id) => this.ops.wrecks(id);
    this.diplo.onChange = () => this.syncStatusBar();
    this.diplo.bind({
      purse: () => this.simMoney,
      spend: (n) => {
        if (this.simMoney < n) return false;
        this.simMoney -= n;
        this.syncStatusBar();
        return true;
      },
      morale: () => this.simMorale,
      day: () => this.simDay,
      wrecks: (id) => this.ops.wrecks(id),
      act: (id, act) => this.launchDiplo(id, act),
    });

    this.scene.add(new THREE.AmbientLight(0xfff6ea, 0.32));
    this.scene.add(new THREE.HemisphereLight(0xd4e7f7, 0x9a8b6a, 0.9));
    this.sun = new THREE.DirectionalLight(0xfff1c8, 1.45);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    this.sun.shadow.intensity = 0.55;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 1.1;
    this.sun.shadow.camera.near = 2;
    this.sun.shadow.camera.far = 4000;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    const sunMat = new THREE.MeshBasicMaterial({
      color: 0xffe29a,
      depthWrite: false,
      fog: false,
    });
    this.sunDisc = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), sunMat);
    this.sunDisc.frustumCulled = false;
    this.sunDisc.renderOrder = 2;
    this.scene.add(this.sunDisc);

    this.scene.add(this.mapRoot);
    this.motor = new Motor();
    this.motor.group.visible = false;
    this.scene.add(this.motor.group);
    this.bindInput();
    this.bindFilters();
    (window as any).__game = this;
  }

  async start() {
    if (this.running) return;
    this.running = true;

    // Load terrain + buildings behind the title screen.
    const loader = new GLTFLoader();
    this.setBoot("Hang on mush…", 0.04);
    try {
      const labelsP = fetch("./models/portsmouth-labels.json").then((r) => r.json()) as Promise<MapLabel[]>;
      const gltf = await this.loadGltf(loader, "./models/portsmouth-terrain.gltf?v=land6", (t) => {
        this.setBoot("Laying out Pompey…", 0.06 + 0.7 * t);
      });
      const labels = await labelsP;
      gltf.scene.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(gltf.scene);
      const centre = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      gltf.scene.position.sub(centre);
      gltf.scene.position.y += centre.y - box.min.y;
      this.mapScene = gltf.scene;
      this.mapRoot.add(gltf.scene);
      // Mesh is X=east, Z=north; default top-down view shows -Z at the top.
      // Negate Z so north is screen-up and east stays screen-right.
      this.mapRoot.scale.z = -1;

      gltf.scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const mesh = o as THREE.Mesh;
          const src = mesh.material as THREE.MeshStandardMaterial;
          const roadPart = mesh.name === "roads" || mesh.name.startsWith("road-");
          const railPart = mesh.name === "rails" || mesh.name.startsWith("rail-");
          const harbourPart = mesh.name.startsWith("harbour-");
          const bridgePart = mesh.name.startsWith("bridge-");
          const powerPart = mesh.name.startsWith("power-");
          const barrierPart = mesh.name.startsWith("barrier-");
          const layer = ["terrain", "buildings", "roads", "rails", "water"].find(
            (name) => mesh.name === name || mesh.parent?.name === name,
          );
          const water = layer === "water";
          const hasColors = Boolean(mesh.geometry.getAttribute("color"));
          const mat = new THREE.MeshLambertMaterial({
            color: hasColors ? 0xffffff : src.color,
            vertexColors: hasColors,
            side: THREE.DoubleSide,
            shadowSide: THREE.DoubleSide,
            transparent: water && src.opacity < 1,
            opacity: water ? src.opacity : 1,
          });
          if (layer === "terrain") {
            mat.color.setHex(0x7e7b73);
            mat.polygonOffset = true;
            mat.polygonOffsetFactor = 2;
            mat.polygonOffsetUnits = 2;
          }
          if (roadPart) {
            const factor =
              mesh.name === "road-marks" ? -5
              : mesh.name === "road-kerbs" ? -3
              : mesh.name === "road-cycleways" ? -2
              : mesh.name === "road-pavements" ? -2
              : -1;
            mat.polygonOffset = true;
            mat.polygonOffsetFactor = factor;
            mat.polygonOffsetUnits = factor;
          }
          if (railPart) {
            const factor = mesh.name === "rail-steel" ? -28 : mesh.name === "rail-sleepers" ? -24 : -20;
            mat.polygonOffset = true;
            mat.polygonOffsetFactor = factor;
            mat.polygonOffsetUnits = factor;
            // Pale granite / light oak — Lambert * 0.32 ambient otherwise reads as tarmac.
            if (mesh.name === "rails") mat.color.setHex(0xe4dccf);
            else if (mesh.name === "rail-sleepers") mat.color.setHex(0xcbb089);
            else if (mesh.name === "rail-steel") mat.color.setHex(0xf3f5f7);
            mat.emissive.setHex(0x3d382e);
            mat.emissiveIntensity = 0.28;
          }
          if (water) {
            mat.polygonOffset = true;
            mat.polygonOffsetFactor = -28;
            mat.polygonOffsetUnits = -28;
            mesh.position.y += 0.2;
          }
          mesh.material = mat;
          mesh.receiveShadow = !railPart;
          mesh.castShadow = harbourPart || bridgePart || powerPart;
          if (bridgePart) this.roadDecor.push(mesh);
          if (powerPart) this.powerDecor.push(mesh);
          if (barrierPart) mesh.visible = false;
          if (layer) this.layerMeshes.set(layer, mesh);
          if (roadPart && mesh.name !== "roads") this.roadDecor.push(mesh);
          if (railPart && mesh.name !== "rails") this.railDecor.push(mesh);
        }
      });

      this.setBoot("Chopping up the island…", 0.78);
      const buildings = this.layerMeshes.get("buildings");
      if (buildings instanceof THREE.Mesh && buildings.parent) {
        const chunks = chunkBuildings(buildings, 380);
        buildings.parent.add(chunks);
        buildings.parent.remove(buildings);
        buildings.geometry.dispose();
        this.layerMeshes.set("buildings", chunks);
        this.buildingChunks = chunks.children as THREE.Mesh[];
      }

      const barrierSrc: THREE.Mesh[] = [];
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.name.startsWith("barrier-")) barrierSrc.push(mesh);
      });
      for (const mesh of barrierSrc) {
        if (!mesh.parent) continue;
        const chunks = chunkBuildings(mesh, 90);
        chunks.name = mesh.name;
        mesh.parent.add(chunks);
        mesh.parent.remove(mesh);
        mesh.geometry.dispose();
        for (const child of chunks.children) {
          child.visible = false;
          this.barrierChunks.push(child);
        }
      }

      this.flattenTerrainUnderRails();
      this.dressRailDeck();

      this.groundMeshes = [];
      for (const name of ["terrain", "roads"] as const) {
        const mesh = this.layerMeshes.get(name);
        if (mesh instanceof THREE.Mesh) {
          mesh.geometry.computeBoundsTree();
          this.groundMeshes.push(mesh);
        }
      }
      for (const chunk of this.buildingChunks) chunk.geometry.computeBoundsTree();

      this.mapRoot.updateMatrixWorld(true);
      addHorizon(this.scene, gltf.scene);
      this.setBoot("Shoreline…", 0.82);
      try {
        await addShore(gltf.scene);
      } catch (err) {
        console.warn("Shore failed to load:", err);
      }
      this.setBoot("Landmarks…", 0.85);
      await this.placeSpinnaker(loader, labels);
      await this.placeForts(loader, labels);
      this.setBoot("Trees and parks…", 0.88);
      await this.placeVegetation(loader);
      await this.placePlaces(loader, labels);
      this.setBoot("Harbour traffic…", 0.91);
      await this.placeShips(loader, labels);
      await this.placeHarbourKit(loader, labels);
      await this.placePowerKit(loader, labels);
      await this.placeBarrierKit(loader);
      this.setBoot("Street kit…", 0.94);
      await this.placeFurnitureKit(loader);
      await this.placeTrains(loader, labels);
      await this.placeTraffic();

      this.buildLabels(labels);
      this.applyFilters();
      this.setBoot("Planning office…", 0.97);
      await this.placeBuilder();
      this.setBoot("Sweet as a nut", 1);

      this.mapSpanX = size.x;
      this.mapSpanZ = size.z;
      this.setLookBounds();
      this.applyZoomLimit();
      this.aerialHeight = TOWN_VIEWS[0].height || 8000;
      this.snapAerial();
      this.controls.update();
      this.clampLookAt();
      this.loadReady = true;
      track("game_loaded", { terrain_bytes: gltf ? 1 : 0 });
      this.enterIfReady();
    } catch (e) {
      console.error("Failed to load terrain:", e);
      captureError(e, { stage: "terrain_load" });
      track("terrain_load_failed");
      this.loadFailed = true;
      this.setBoot("Couldn't load the map, mush. Refresh.", 0);
      if (this.bootEl) this.bootEl.setAttribute("aria-busy", "false");
      if (this.wantPlay) this.showBoot();
      return;
    }
  }

  private async loadGltf(loader: GLTFLoader, url: string, onPct: (t: number) => void): Promise<GLTF> {
    const specRes = await fetch(url);
    if (!specRes.ok) throw new Error(`terrain gltf ${specRes.status}`);
    const spec = (await specRes.json()) as {
      buffers?: { uri?: string; byteLength?: number }[];
    };
    const binUri = spec.buffers?.[0]?.uri;
    const expected = spec.buffers?.[0]?.byteLength ?? 0;
    const cacheKey = "__simpompey_terrain_bin__";
    const cacheWasEnabled = THREE.Cache.enabled;
    if (binUri && !binUri.startsWith("data:") && expected > 0) {
      const binUrl = new URL(binUri, new URL(url, window.location.href)).href;
      const bin = await fetchRangedArrayBuffer(binUrl, expected, onPct);
      spec.buffers![0].uri = cacheKey;
      THREE.Cache.enabled = true;
      THREE.Cache.add(cacheKey, bin);
    }
    try {
      return await new Promise<GLTF>((resolve, reject) => {
        loader.parse(JSON.stringify(spec), "", resolve, reject);
      });
    } finally {
      THREE.Cache.remove(cacheKey);
      THREE.Cache.enabled = cacheWasEnabled;
    }
  }

  private bindTitle() {
    document.getElementById("title-explore")?.addEventListener("click", () => {
      this.enterMode("explore");
    });
    document.getElementById("title-plan")?.addEventListener("click", () => {
      this.showBriefing();
    });
    document.getElementById("title-take-office")?.addEventListener("click", () => {
      this.enterMode("plan");
    });
  }

  private showBriefing() {
    const title = this.titleEl;
    const briefing = document.getElementById("title-briefing");
    const menu = document.getElementById("title-menu");
    if (!title || !briefing || !menu) {
      this.enterMode("plan");
      return;
    }
    menu.hidden = true;
    briefing.hidden = false;
    title.classList.add("is-briefing");
    title.setAttribute("aria-labelledby", "briefing-title");
    document.getElementById("briefing-title")?.focus();
  }

  private setBoot(label: string, amount: number) {
    const pct = Math.max(0, Math.min(1, amount));
    if (this.bootStatus) this.bootStatus.textContent = label;
    if (this.bootFill) this.bootFill.style.width = `${Math.round(pct * 100)}%`;
    if (this.bootBar) this.bootBar.setAttribute("aria-valuenow", String(Math.round(pct * 100)));
    this.bootEl?.style.setProperty("--boot-pct", `${Math.round(pct * 100)}%`);
    if (this.titleFill) this.titleFill.style.width = `${Math.round(pct * 100)}%`;
    if (this.titleLoad) this.titleLoad.textContent = this.loadFailed ? label : label;
  }

  private hideTitle() {
    document.body.classList.remove("is-title");
    const el = this.titleEl;
    if (!el) return;
    el.classList.add("is-done");
    el.setAttribute("aria-hidden", "true");
    window.setTimeout(() => el.remove(), 700);
  }

  private showBoot() {
    document.body.classList.add("is-booting");
    this.bootEl?.removeAttribute("hidden");
    this.bootEl?.setAttribute("aria-busy", this.loadFailed ? "false" : "true");
  }

  private enterMode(mode: "explore" | "plan") {
    this.playMode = mode;
    this.wantPlay = true;
    this.hideTitle();
    this.enterIfReady();
  }

  private enterIfReady() {
    if (!this.wantPlay) return;
    if (this.loadFailed) {
      this.showBoot();
      return;
    }
    if (!this.loadReady) {
      this.showBoot();
      return;
    }
    if (this.playing) return;
    this.playing = true;
    track("run_started", { mode: this.playMode });
    startReplay();
    this.controls.enabled = true;
    this.applyPlayMode();
    this.hideBoot();
    this.beginLoop();
    this.canvas.focus();
  }

  private applyPlayMode() {
    const plan = this.playMode === "plan";
    document.body.classList.toggle("is-plan", plan);
    document.body.classList.toggle("is-explore", !plan);
    this.setLookBounds();
    this.applyZoomLimit();
    this.clearMapClip();
    this.fillViewSelect();
    this.refreshCensus();
    this.syncStatusBar();
    this.applyFilters();
    this.aerialHeight = plan ? this.fitHeight() : TOWN_VIEWS[0].height || 8000;
    if (plan) {
      this.inbox.start();
      this.defence.reset();
      this.sorties.reset();
      this.ops.reset();
      this.training.reset();
      this.diplo.reset();
      this.nextRaidDay = firstRaidDay();
      this.raidWave = 0;
      this.moraleShift = 0;
      this.setPaused(false);
    }
    this.snapAerial();
  }

  private tickSim(dt: number) {
    if (this.playMode !== "plan" || !this.playing || this.battling || this.paused) return;
    this.simDayAcc += dt;
    if (this.simDayAcc < DAY_SECONDS) return;
    const steps = Math.floor(this.simDayAcc / DAY_SECONDS);
    this.simDayAcc -= steps * DAY_SECONDS;
    for (let i = 0; i < steps; i++) {
      this.simDay += 1;
      this.inbox.onDay(this.simDay);
      if (this.sorties.dueOn(this.simDay)) this.finishStrike();
      if (this.ops.dueOn(this.simDay)) this.finishCovert();
      if (this.training.dueOn(this.simDay)) this.finishTrain();
      for (const note of this.diplo.onDay(this.simDay)) {
        this.moraleShift += note.morale;
        if (note.rush) this.nextRaidDay = Math.min(this.nextRaidDay, this.simDay + 2);
        this.postDiplo(note);
      }
      if (this.simDay >= this.nextRaidDay) {
        this.beginRaid();
        break;
      }
    }
    this.syncStatusBar();
  }

  private beginRaid() {
    if (this.battling || !this.mapScene || this.playMode !== "plan") return;
    const faction = this.diplo.nextRaider(this.raidWave, this.simDay);
    if (!faction) {
      this.nextRaidDay = followingRaidDay(this.simDay);
      return;
    }
    this.battling = true;
    this.inbox.close();
    if (this.driving) this.setDriving(false);
    this.setMapOpen(false);
    this.setLayersOpen(false);
    this.setPeopleOpen(false);
    this.setDefenceOpen(false);
    this.setOffenceOpen(false);
    this.setDiplomacyOpen(false);
    this.builder?.setOverlay("none");
    const jammed = faction.jams || this.raidWave >= 2;
    const drones = this.defence.wave(jammed);
    this.raid.begin(
      this.mapScene,
      (x, z) => this.sampleGround(x, z),
      faction,
      this.simDay,
      this.simMilitia,
      (x, z, radius, limit) => this.builder?.ruinNear(x, z, radius, limit) ?? [],
      drones,
      this.training.quality() + Math.round(this.training.close() * 140),
    );
    this.militia?.setVisible(true);
    this.snapView(faction.view);
  }

  private endRaid() {
    const report = this.raid.report;
    this.raid.standDown();
    this.battling = false;
    this.nextRaidDay = followingRaidDay(this.simDay);
    this.raidWave += 1;
    if (report) {
      this.militia?.applyLosses(report.lost);
      this.simMilitia = this.militia?.count ?? Math.max(0, this.simMilitia - report.lost);
      this.defence.attrition(report.outcome === "hold" ? 0.05 : report.outcome === "scar" ? 0.14 : 0.3);
      this.moraleShift += report.morale;
      this.simMoney = Math.max(0, this.simMoney - report.purse);
      this.inbox.pushNotice({
        kind: "emergency",
        day: this.simDay,
        from: report.faction.from,
        title: report.title,
        body: report.body,
        view: report.faction.viewId,
      });
    }
    this.refreshCensus();
    this.syncStatusBar();
    this.applyFilters();
    this.canvas.focus();
  }

  private launchStrike(id: StrikeId, weight: StrikeWeight) {
    if (this.battling || this.playMode !== "plan") return;
    const roster = this.militia?.count ?? this.simMilitia + this.outCount();
    const plan = this.sorties.plan(
      id,
      weight,
      roster,
      this.simDay,
      this.ops.away,
      this.ops.wrecks(id),
      this.training.away,
    );
    if (!plan || plan.blocked) return;
    const kit = this.defence.detach(plan.kitShare);
    const job = this.sorties.launch(plan, kit, this.simDay);
    if (!job) {
      this.defence.attach(kit, 0, false);
      return;
    }
    this.noteBetrayal(id);
    this.refreshCensus();
    this.syncStatusBar();
    this.defence.sync();
    this.inbox.pushNotice({
      kind: "briefing",
      day: this.simDay,
      from: job.target.from,
      title: `${WEIGHTS[weight].label} off to ${job.target.name}`,
      body: `${job.sent.toLocaleString("en-GB")} gone ${job.target.water ? "over the water" : "up the cut"} to ${job.target.where}. ${
        job.kit.count ? `${job.kit.count} birds with them.` : "Went light."
      } Back day ${job.due}. Don't send another party till they're in.`,
      view: job.target.view.id,
    });
    this.snapView(job.target.view);
  }

  private finishStrike() {
    const job = this.sorties.job;
    if (!job) return;
    const report = this.sorties.finish(this.simDay, this.ops.wrecks(job.target.id), this.training.gradeForStrike());
    if (!report) return;
    this.defence.attach(job.kit, report.kitFrac, job.target.jams);
    this.militia?.applyLosses(report.lost);
    this.moraleShift += report.morale;
    this.simMoney += report.loot;
    this.inbox.pushNotice({
      kind: report.outcome === "break" ? "emergency" : "briefing",
      day: this.simDay,
      from: report.target.from,
      title: report.title,
      body: report.body,
      view: report.target.view.id,
    });
    this.refreshCensus();
    this.syncStatusBar();
    this.defence.sync();
  }

  private launchCovert(id: CovertId) {
    if (this.battling || this.playMode !== "plan") return;
    const roster = this.militia?.count ?? this.simMilitia + this.outCount();
    const home = Math.max(0, roster - this.outCount());
    const preview = this.ops.preview(id, this.defence.kitLens(home));
    if (!preview || preview.blocked) return;
    const kit = this.defence.takeNeed(preview.op.need);
    if (preview.op.need.drones && kit.count < preview.op.need.drones) {
      this.defence.attach(kit, 0, false);
      return;
    }
    const job = this.ops.launch(preview.op, kit, preview.chance, this.simDay);
    if (!job) {
      this.defence.attach(kit, 0, false);
      return;
    }
    this.noteBetrayal(preview.op.target);
    this.refreshCensus();
    this.syncStatusBar();
    this.defence.sync();
    this.inbox.pushNotice({
      kind: "briefing",
      day: this.simDay,
      from: job.op.from,
      title: `${job.op.name} is out`,
      body: `${job.people} gone quiet to ${job.op.where}. ${job.kit.count ? `${job.kit.count} birds with them.` : "On foot."} Chance is ${Math.round(job.chance * 100)}%. Back day ${job.due}.`,
      view: job.op.view.id,
    });
    this.snapView(job.op.view);
  }

  private finishCovert() {
    const job = this.ops.job;
    if (!job) return;
    const hit = this.ops.roll(this.simDay);
    const wrecked = hit ? this.wreckCovert(job.op) : [];
    const report = this.ops.finish(this.simDay, wrecked.map((w) => w.name), hit);
    if (!report) return;
    this.defence.attach(job.kit, report.kitFrac, false);
    this.militia?.applyLosses(report.lost);
    this.moraleShift += report.morale;
    this.inbox.pushNotice({
      kind: report.hit ? "briefing" : "emergency",
      day: this.simDay,
      from: report.op.from,
      title: report.title,
      body: report.body,
      view: report.op.view.id,
    });
    this.refreshCensus();
    this.syncStatusBar();
    this.defence.sync();
    if (report.hit && wrecked[0]) this.snapView(report.op.view);
  }

  private wreckCovert(op: CovertOp) {
    const p = osmLocal(op.lat, op.lon);
    return this.builder?.ruinKey(p.x, p.y, 120) ?? [];
  }

  private launchDiplo(id: NeighbourId, act: DiploAct) {
    if (this.battling || this.playMode !== "plan") return;
    const preview = this.diplo.preview(id, act);
    if (!preview || preview.blocked) return;
    if (preview.cost > 0) {
      if (this.simMoney < preview.cost) return;
      this.simMoney -= preview.cost;
    }
    const report = this.diplo.apply(id, act, this.simDay);
    if (!report) {
      this.simMoney += preview.cost;
      return;
    }
    this.applyDiplo(report);
  }

  private noteBetrayal(id: StrikeId) {
    const report = this.diplo.betray(id, this.simDay);
    if (report) this.applyDiplo(report);
  }

  private postDiplo(report: DiploReport) {
    this.inbox.pushNotice({
      kind: report.stance === "war" || report.rush ? "emergency" : "briefing",
      day: this.simDay,
      from: report.neighbour.from,
      title: report.title,
      body: report.body,
      view: report.view,
    });
  }

  private applyDiplo(report: DiploReport) {
    this.moraleShift += report.morale;
    if (report.chips) this.defence.chips += report.chips;
    if (report.rush) this.nextRaidDay = Math.min(this.nextRaidDay, this.simDay + 2);
    this.postDiplo(report);
    this.refreshCensus();
    this.syncStatusBar();
    this.defence.sync();
    this.diplo.sync();
    const view = this.playViews().find((v) => v.id === report.view) ?? TOWN_VIEWS.find((v) => v.id === report.view);
    if (view) this.snapView(view);
  }

  private launchTrain(id: CourseId) {
    if (this.battling || this.playMode !== "plan") return;
    const roster = this.militia?.count ?? this.simMilitia + this.outCount();
    const home = Math.max(0, roster - this.outCount());
    const preview = this.training.preview(id, this.defence.trainLens(home));
    if (!preview || preview.blocked) return;
    if (this.simMoney < preview.course.cost) return;
    this.simMoney -= preview.course.cost;
    const job = this.training.launch(id, this.simDay);
    if (!job) {
      this.simMoney += preview.course.cost;
      return;
    }
    this.refreshCensus();
    this.syncStatusBar();
    this.defence.sync();
    this.inbox.pushNotice({
      kind: "briefing",
      day: this.simDay,
      from: "Militia, Dockyard",
      title: `${job.course.name} is on`,
      body: `${job.people} gone on ${job.course.name.toLowerCase()} for ${job.course.days} day${job.course.days === 1 ? "" : "s"}. Back day ${job.due}. They'll come back harder, not more of them.`,
      view: "dockyard",
    });
  }

  private finishTrain() {
    const report = this.training.finish(this.simDay);
    if (!report) return;
    this.inbox.pushNotice({
      kind: "briefing",
      day: this.simDay,
      from: "Militia, Dockyard",
      title: report.title,
      body: report.body,
      view: "dockyard",
    });
    this.refreshCensus();
    this.syncStatusBar();
    this.defence.sync();
  }

  private outCount() {
    return this.sorties.away + this.ops.away + this.training.away;
  }

  private refreshCensus() {
    if (!this.builder) return;
    const sw = osmLocal(PORTSEA_SOUTH, PORTSEA_WEST);
    const ne = osmLocal(PORTSEA_NORTH, PORTSEA_EAST);
    this.simPeople = this.builder.peopleInRect(sw.x, sw.y, ne.x, ne.y);
    const mood = this.builder.moraleInRect(sw.x, sw.y, ne.x, ne.y);
    this.simMorale = mood
      ? Math.max(1, Math.min(99, mood + this.moraleShift))
      : 0;
    const roster = this.militia?.count ?? 0;
    this.simMilitia = Math.max(0, roster - this.outCount());
  }

  private syncStatusBar() {
    if (this.dayEl) this.dayEl.textContent = String(this.simDay);
    if (this.moneyEl) {
      this.moneyEl.textContent = new Intl.NumberFormat("en-GB", {
        style: "currency",
        currency: "GBP",
        maximumFractionDigits: 0,
      }).format(this.simMoney);
    }
    if (this.peopleEl) {
      this.peopleEl.textContent = this.simPeople
        ? this.simPeople.toLocaleString("en-GB")
        : "—";
    }
    if (this.militiaEl) {
      const grade = this.training.quality() > 8 ? this.training.grade().toLowerCase() : "";
      if (!this.simMilitia && !this.outCount()) {
        this.militiaEl.textContent = "—";
      } else if (this.outCount()) {
        this.militiaEl.textContent = `${this.simMilitia.toLocaleString("en-GB")} · ${this.outCount().toLocaleString("en-GB")} out${grade ? ` · ${grade}` : ""}`;
      } else if (grade) {
        this.militiaEl.textContent = `${this.simMilitia.toLocaleString("en-GB")} · ${grade}`;
      } else {
        this.militiaEl.textContent = this.simMilitia.toLocaleString("en-GB");
      }
    }
    const mood = this.simMorale ? moraleMood(this.simMorale) : null;
    const tones: Array<"good" | "ok" | "warn" | "bad"> = ["good", "ok", "warn", "bad"];
    const paintTone = (el: HTMLElement | null, tone: string | null) => {
      if (!el) return;
      for (const t of tones) el.classList.toggle(`is-${t}`, t === tone);
    };
    if (this.moraleEl) {
      this.moraleEl.textContent = mood ? `${mood.word} · ${this.simMorale}` : "—";
      paintTone(this.moraleEl, mood?.tone ?? null);
    }
    if (this.peopleMoraleWord) {
      this.peopleMoraleWord.textContent = mood?.word ?? "—";
      paintTone(this.peopleMoraleWord, mood?.tone ?? null);
    }
    if (this.peopleMoraleScore) {
      this.peopleMoraleScore.textContent = this.simMorale ? String(this.simMorale) : "—";
      paintTone(this.peopleMoraleScore, mood?.tone ?? null);
    }
    if (this.peopleMoraleFill) {
      this.peopleMoraleFill.style.width = this.simMorale ? `${this.simMorale}%` : "0%";
      paintTone(this.peopleMoraleFill, mood?.tone ?? null);
    }
  }

  private hideBoot() {
    document.body.classList.remove("is-booting");
    const el = this.bootEl;
    if (!el) return;
    el.classList.add("is-done");
    el.setAttribute("aria-busy", "false");
    window.setTimeout(() => el.remove(), 700);
  }

  private beginLoop() {
    if (this.loopStarted) return;
    this.loopStarted = true;
    this.clock.start();
    window.addEventListener("resize", this.resize);
    this.resize();
    this.loop();
  }

  stop() {
    this.running = false;
    window.removeEventListener("resize", this.resize);
    cancelAnimationFrame(this.rafId);
    this.renderer.dispose();
  }

  private resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.applyZoomLimit();
  };

  private loop = () => {
    if (!this.running) return;
    const dt = Math.min(this.clock.getDelta(), 0.1);

    if (this.driving) this.updateDrive(dt);
    else {
      this.syncNavSpeed();
      this.updateFly(dt);
      this.tickCamPad(dt);
      this.syncTerrainLimits();
    }
    if (!this.paused) {
      this.harbour?.update(dt);
      this.trains?.update(dt);
      this.tickSim(dt);
      this.raid.update(dt);
      if (this.traffic && this.mapScene) {
        const look = this.driving && this.motor ? this.motor.position : this.controls.target;
        this.labelScratch.copy(look);
        this.mapScene.worldToLocal(this.labelScratch);
        this.traffic.update(
          dt,
          this.labelScratch.x,
          this.labelScratch.z,
          this.camera.position.distanceTo(this.controls.target),
          this.filters.roads,
        );
      }
    }
    if (!this.driving) this.controls.update();
    if (!this.driving) {
      this.liftCameraOffTerrain();
      this.clampLookAt();
    }
    this.syncCompass();
    this.updateSun();
    this.updateBarriers();
    const coverLift = Math.min(12, Math.max(0, (this.camera.position.y - 30) * 0.012));
    if (this.groundCover) this.groundCover.position.y = coverLift;
    const railLift = coverLift + 0.32;
    const rails = this.layerMeshes.get("rails");
    if (rails) rails.position.y = railLift;
    for (const extra of this.railDecor) extra.position.y = railLift;
    this.renderer.setScissorTest(false);
    this.renderer.getSize(this.miniSize);
    this.renderer.setViewport(0, 0, this.miniSize.x, this.miniSize.y);
    this.renderer.setScissor(0, 0, this.miniSize.x, this.miniSize.y);
    this.renderer.render(this.scene, this.camera);
    if (this.driving) this.renderMinimap();
    this.updateLabels();

    this.rafId = requestAnimationFrame(this.loop);
  };

  private renderMinimap() {
    const motor = this.motor;
    const frame = this.minimapEl;
    if (!motor || !frame || frame.hidden) return;

    const canvasRect = this.canvas.getBoundingClientRect();
    const rect = frame.getBoundingClientRect();
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const x = rect.left - canvasRect.left;
    const y = canvasRect.bottom - rect.bottom;
    const size = Math.min(rect.width, rect.height);
    if (size < 8) return;

    const p = motor.position;
    this.miniCam.position.set(p.x, p.y + 220, p.z);
    this.miniCam.up.set(0, 0, -1);
    this.miniCam.lookAt(p.x, p.y, p.z);
    this.miniCam.updateProjectionMatrix();

    motor.group.visible = false;
    this.sunDisc.visible = false;
    const barrierWas: boolean[] = [];
    for (const chunk of this.barrierChunks) {
      barrierWas.push(chunk.visible);
      chunk.visible = false;
    }
    const shadows = this.renderer.shadowMap.enabled;
    this.renderer.shadowMap.enabled = false;

    this.renderer.setScissorTest(true);
    this.renderer.setScissor(x, y, size, size);
    this.renderer.setViewport(x, y, size, size);
    this.renderer.setClearColor(0x1a2a32, 1);
    this.renderer.clear(true, true, true);
    this.renderer.render(this.scene, this.miniCam);

    this.renderer.shadowMap.enabled = shadows;
    this.sunDisc.visible = true;
    motor.group.visible = true;
    for (let i = 0; i < this.barrierChunks.length; i++) {
      this.barrierChunks[i].visible = barrierWas[i] ?? false;
    }
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.setScissor(0, 0, w, h);
    this.renderer.setClearColor(0x87a8b4, 1);

    if (this.minimapMarker) {
      const deg = THREE.MathUtils.radToDeg(-motor.heading) + 180;
      this.minimapMarker.style.setProperty("--heading", `${deg}deg`);
    }
  }

  private updateFly(dt: number) {
    if (this.driving || this.battling) return;
    const k = this.keys;
    const dx = Number(k.d || k.ArrowRight) - Number(k.a || k.ArrowLeft);
    const dz = Number(k.s || k.ArrowDown) - Number(k.w || k.ArrowUp);
    const dy = Number(k.e) - Number(k.q);
    if (dx === 0 && dz === 0 && dy === 0) return;

    const dist = this.camera.position.distanceTo(this.controls.target);
    const speed = Math.max(NAV_FLY_MIN, dist * 0.85) * (k.Shift ? 2.2 : 1);

    this.camera.getWorldDirection(this.camForward);
    this.camForward.y = 0;
    if (this.camForward.lengthSq() < 1e-6) {
      this.camForward.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
      this.camForward.y = 0;
    }
    if (this.camForward.lengthSq() < 1e-6) this.camForward.set(0, 0, -1);
    this.camForward.normalize();
    this.camRight.crossVectors(this.camForward, new THREE.Vector3(0, 1, 0)).normalize();

    this.camMove
      .set(0, 0, 0)
      .addScaledVector(this.camRight, dx * speed * dt)
      .addScaledVector(this.camForward, -dz * speed * dt);
    this.camMove.y += dy * speed * dt;

    this.camera.position.add(this.camMove);
    this.controls.target.add(this.camMove);
    this.controls.target.y = Math.max(0, this.controls.target.y);
    this.liftCameraOffTerrain();
    this.clampLookAt();
  }

  private bindInput() {
    const keyFromCode = (code: string): keyof typeof this.keys | null => {
      switch (code) {
        case "KeyW": return "w";
        case "KeyA": return "a";
        case "KeyS": return "s";
        case "KeyD": return "d";
        case "KeyQ": return "q";
        case "KeyE": return "e";
        case "ArrowUp": return "ArrowUp";
        case "ArrowDown": return "ArrowDown";
        case "ArrowLeft": return "ArrowLeft";
        case "ArrowRight": return "ArrowRight";
        case "ShiftLeft":
        case "ShiftRight": return "Shift";
        case "Space": return "space";
        default: return null;
      }
    };
    const onDown = (e: KeyboardEvent) => {
      if (!this.playing) return;
      if (e.code === "Escape") {
        const sources = document.getElementById("sources") as HTMLDialogElement | null;
        if (sources?.open) {
          sources.close();
          e.preventDefault();
          return;
        }
        if (this.inbox.open) {
          this.inbox.close();
          e.preventDefault();
          return;
        }
        if (this.battling) {
          if (this.raid.resolved) this.endRaid();
          e.preventDefault();
          return;
        }
      }
      if (e.code === "Space" && !e.repeat && this.playMode === "plan" && !this.driving) {
        const sourcesOpen = (document.getElementById("sources") as HTMLDialogElement | null)?.open;
        if (!this.inbox.open && !sourcesOpen) {
          this.setPaused(!this.paused);
          e.preventDefault();
          return;
        }
      }
      if (this.battling) {
        e.preventDefault();
        return;
      }
      if (e.code === "KeyI" && !e.repeat && this.playMode === "plan") {
        this.inbox.toggle();
        e.preventDefault();
        return;
      }
      if (e.code === "Escape" && this.driving) {
        this.setDriving(false);
        e.preventDefault();
        return;
      }
      if (e.code === "Escape" && this.builder?.active) {
        if (this.builder.tool !== "query") {
          this.builder.setTool("query");
          if (!this.layersOpen && !this.peopleOpen && !this.defenceOpen && !this.offenceOpen && !this.diplomacyOpen) this.setPlanning(false);
        } else if (this.layersOpen) {
          this.setLayersOpen(false);
        } else if (this.peopleOpen) {
          this.setPeopleOpen(false);
        } else if (this.defenceOpen) {
          this.setDefenceOpen(false);
        } else if (this.offenceOpen) {
          this.setOffenceOpen(false);
        } else if (this.diplomacyOpen) {
          this.setDiplomacyOpen(false);
        } else if (this.mapOpen) {
          this.setMapOpen(false);
        }
        e.preventDefault();
        return;
      }
      if (e.code === "Escape" && (this.layersOpen || this.peopleOpen || this.defenceOpen || this.offenceOpen || this.diplomacyOpen || this.mapOpen) && !this.driving) {
        if (this.layersOpen) this.setLayersOpen(false);
        else if (this.peopleOpen) this.setPeopleOpen(false);
        else if (this.defenceOpen) this.setDefenceOpen(false);
        else if (this.offenceOpen) this.setOffenceOpen(false);
        else if (this.diplomacyOpen) this.setDiplomacyOpen(false);
        else this.setMapOpen(false);
        e.preventDefault();
        return;
      }
      if (e.code === "KeyM" && !e.repeat) {
        this.setMapOpen(!this.mapOpen);
        e.preventDefault();
        return;
      }
      if (e.code === "KeyP" && !e.repeat && this.playMode === "plan") {
        this.setPeopleOpen(!this.peopleOpen);
        e.preventDefault();
        return;
      }
      if (e.code === "KeyF" && !e.repeat && this.playMode === "plan") {
        this.setDefenceOpen(!this.defenceOpen);
        e.preventDefault();
        return;
      }
      if (e.code === "KeyO" && !e.repeat && this.playMode === "plan") {
        this.setOffenceOpen(!this.offenceOpen);
        e.preventDefault();
        return;
      }
      if (e.code === "KeyN" && !e.repeat && this.playMode === "plan") {
        this.setDiplomacyOpen(!this.diplomacyOpen);
        e.preventDefault();
        return;
      }
      if (e.code === "KeyB" && !e.repeat) {
        this.setLayersOpen(!this.layersOpen);
        e.preventDefault();
        return;
      }
      if (e.code === "KeyC" && !e.repeat) {
        this.setDriving(!this.driving);
        e.preventDefault();
        return;
      }
      if (this.handlePlanKey(e)) {
        e.preventDefault();
        return;
      }
      if ((e.code === "KeyT" || e.code === "Home") && !e.repeat) {
        this.snapView(TOWN_VIEWS[0]);
        e.preventDefault();
        return;
      }
      if (e.code === "BracketLeft" && !e.repeat) {
        this.cycleView(-1);
        e.preventDefault();
        return;
      }
      if (e.code === "BracketRight" && !e.repeat) {
        this.cycleView(1);
        e.preventDefault();
        return;
      }
      const key = keyFromCode(e.code);
      if (!key) return;
      this.keys[key] = true;
      if (key !== "Shift") e.preventDefault();
    };
    const onUp = (e: KeyboardEvent) => {
      const key = keyFromCode(e.code);
      if (!key) return;
      this.keys[key] = false;
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);

    // Prevent focus loss from driving the browser away
    this.canvas.tabIndex = 0;
    this.canvas.addEventListener("click", () => this.canvas.focus());
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    this.canvas.addEventListener("dblclick", this.zoomToPoint);
    this.canvas.addEventListener("pointerdown", this.onPlanPointer);
    this.canvas.addEventListener("pointermove", this.onPlanPointer);
    this.canvas.addEventListener("pointerup", this.onPlanPointer);
    this.canvas.addEventListener("pointerleave", this.onPlanPointer);
    this.driveBtn?.addEventListener("click", () => this.setDriving(!this.driving));
    document.getElementById("sim-pause")?.addEventListener("click", () => {
      if (this.playMode !== "plan" || !this.playing) return;
      this.setPaused(!this.paused);
      this.canvas.focus();
    });
    this.aerialBtn?.addEventListener("click", () => this.snapView(TOWN_VIEWS[0]));
    document.getElementById("hud")?.addEventListener("click", (e) => {
      const tab = (e.target as HTMLElement | null)?.closest("[data-panel]") as HTMLElement | null;
      if (tab?.dataset.panel === "map") this.setMapOpen(!this.mapOpen);
      if (tab?.dataset.panel === "layers") this.setLayersOpen(!this.layersOpen);
      if (tab?.dataset.panel === "people") this.setPeopleOpen(!this.peopleOpen);
      if (tab?.dataset.panel === "defence") this.setDefenceOpen(!this.defenceOpen);
      if (tab?.dataset.panel === "offence") this.setOffenceOpen(!this.offenceOpen);
      if (tab?.dataset.panel === "diplomacy") this.setDiplomacyOpen(!this.diplomacyOpen);
    });
    document.getElementById("dock-map")?.addEventListener("click", (e) => {
      if ((e.target as HTMLElement | null)?.closest("[data-close='map']")) this.setMapOpen(false);
    });
    document.getElementById("dock-layers")?.addEventListener("click", (e) => {
      if ((e.target as HTMLElement | null)?.closest("[data-close='layers']")) this.setLayersOpen(false);
    });
    document.getElementById("dock-people")?.addEventListener("click", (e) => {
      if ((e.target as HTMLElement | null)?.closest("[data-close='people']")) this.setPeopleOpen(false);
    });
    document.getElementById("dock-defence")?.addEventListener("click", (e) => {
      if ((e.target as HTMLElement | null)?.closest("[data-close='defence']")) this.setDefenceOpen(false);
    });
    document.getElementById("dock-offence")?.addEventListener("click", (e) => {
      if ((e.target as HTMLElement | null)?.closest("[data-close='offence']")) this.setOffenceOpen(false);
    });
    document.getElementById("dock-diplomacy")?.addEventListener("click", (e) => {
      if ((e.target as HTMLElement | null)?.closest("[data-close='diplomacy']")) this.setDiplomacyOpen(false);
    });
    this.bindViews();
    this.bindCamPad();
    this.bindDrivePad();
    this.bindTitle();
    this.bindSources();
    this.inbox.bind();
    this.inbox.onGo = (viewId) => {
      const view = this.playViews().find((v) => v.id === viewId) ?? TOWN_VIEWS.find((v) => v.id === viewId);
      if (view) this.snapView(view);
    };
  }

  private bindDrivePad() {
    const pad = document.getElementById("drive-pad");
    if (!pad) return;
    const buttonOf = (e: Event) =>
      (e.target as HTMLElement | null)?.closest("[data-drive]") as HTMLElement | null;
    const syncHold = () => {
      this.driveHold.clear();
      for (const held of this.drivePointers.values()) this.driveHold.add(held);
      for (const btn of pad.querySelectorAll<HTMLElement>("[data-drive]")) {
        btn.classList.toggle("is-held", this.driveHold.has(btn.dataset.drive ?? ""));
      }
    };
    pad.addEventListener("pointerdown", (e) => {
      const btn = buttonOf(e);
      const action = btn?.dataset.drive;
      if (!btn || !action || !this.driving) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        /* capture is optional on some browsers */
      }
      this.drivePointers.set(e.pointerId, action);
      syncHold();
    });
    const release = (e: PointerEvent) => {
      if (!this.drivePointers.has(e.pointerId)) return;
      this.drivePointers.delete(e.pointerId);
      syncHold();
    };
    pad.addEventListener("pointerup", release);
    pad.addEventListener("pointercancel", release);
    pad.addEventListener("lostpointercapture", release, true);
  }

  private bindCamPad() {
    const pad = document.getElementById("cam-pad");
    if (!pad) return;
    const actionOf = (e: Event) =>
      ((e.target as HTMLElement | null)?.closest("[data-cam]") as HTMLElement | null)?.dataset.cam ?? null;
    pad.addEventListener("pointerdown", (e) => {
      const action = actionOf(e);
      if (!action || this.driving) return;
      e.preventDefault();
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        /* pointer capture is optional; hold-to-repeat still stops on pointerup */
      }
      this.nudgeCam(action);
      if (action !== "north") {
        this.camHold = action;
        this.camHoldAt = performance.now();
      }
    });
    const stop = () => {
      this.camHold = null;
    };
    pad.addEventListener("pointerup", stop);
    pad.addEventListener("pointercancel", stop);
    pad.addEventListener("lostpointercapture", stop);
    pad.addEventListener("click", (e) => {
      if (actionOf(e) === "north") this.nudgeCam("north");
    });
  }

  private tickCamPad(dt: number) {
    if (!this.camHold || this.driving) return;
    if (performance.now() - this.camHoldAt < 280) return;
    const turn = 0.95 * dt;
    const tilt = 0.7 * dt;
    switch (this.camHold) {
      case "rot-ccw":
        this.orbitBy(-turn, 0, 1);
        break;
      case "rot-cw":
        this.orbitBy(turn, 0, 1);
        break;
      case "tilt-up":
        this.orbitBy(0, -tilt, 1);
        break;
      case "tilt-down":
        this.orbitBy(0, tilt, 1);
        break;
      case "zoom-in":
        this.orbitBy(0, 0, Math.pow(0.22, dt));
        break;
      case "zoom-out":
        this.orbitBy(0, 0, Math.pow(4.6, dt));
        break;
      default:
        break;
    }
  }

  private nudgeCam(action: string) {
    if (this.driving) return;
    if (action === "north") {
      this.orbitBy(-this.controls.getAzimuthalAngle(), 0, 1);
      this.canvas.focus();
      return;
    }
    switch (action) {
      case "rot-ccw":
        this.orbitBy(-0.14, 0, 1);
        break;
      case "rot-cw":
        this.orbitBy(0.14, 0, 1);
        break;
      case "tilt-up":
        this.orbitBy(0, -0.1, 1);
        break;
      case "tilt-down":
        this.orbitBy(0, 0.1, 1);
        break;
      case "zoom-in":
        this.orbitBy(0, 0, 0.72);
        break;
      case "zoom-out":
        this.orbitBy(0, 0, 1.38);
        break;
      default:
        break;
    }
    this.canvas.focus();
  }

  private orbitBy(dTheta: number, dPhi: number, dolly: number) {
    this.camQuat.setFromUnitVectors(this.camera.up, this.camYUp);
    this.camQuatInv.copy(this.camQuat).invert();
    this.camOffset.copy(this.camera.position).sub(this.controls.target).applyQuaternion(this.camQuat);
    this.camSpherical.setFromVector3(this.camOffset);
    this.camSpherical.theta += dTheta;
    this.camSpherical.phi += dPhi;
    if (dolly !== 1) this.camSpherical.radius *= dolly;
    this.camOffset.setFromSpherical(this.camSpherical).applyQuaternion(this.camQuatInv);
    this.camera.position.copy(this.controls.target).add(this.camOffset);
    this.syncTerrainLimits();
    this.camSpherical.phi = THREE.MathUtils.clamp(
      this.camSpherical.phi,
      this.controls.minPolarAngle + 0.02,
      this.controls.maxPolarAngle,
    );
    this.camSpherical.radius = THREE.MathUtils.clamp(
      this.camSpherical.radius,
      this.controls.minDistance,
      this.controls.maxDistance,
    );
    this.camOffset.setFromSpherical(this.camSpherical).applyQuaternion(this.camQuatInv);
    this.camera.position.copy(this.controls.target).add(this.camOffset);
    this.camera.up.copy(this.camYUp);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    this.liftCameraOffTerrain();
    this.clampLookAt();
  }

  private syncCompass() {
    if (!this.compassRose) return;
    this.northView.copy(this.northWorld).transformDirection(this.camera.matrixWorldInverse);
    if (this.northView.x * this.northView.x + this.northView.y * this.northView.y < 1e-8) return;
    const deg = THREE.MathUtils.radToDeg(Math.atan2(this.northView.x, this.northView.y));
    this.compassRose.style.setProperty("--heading", `${deg}deg`);
  }

  private playViews(): TownView[] {
    if (this.playMode !== "plan") return TOWN_VIEWS;
    return TOWN_VIEWS.filter((v) => v.aerial || inPortsea(v.lat, v.lon));
  }

  private bindViews() {
    const select = this.viewSelect;
    if (!select) return;
    this.fillViewSelect();
    select.addEventListener("change", () => {
      const view = this.playViews().find((v) => v.id === select.value);
      if (view) this.snapView(view);
    });
  }

  private fillViewSelect() {
    const select = this.viewSelect;
    if (!select) return;
    const views = this.playViews();
    select.replaceChildren();
    for (const view of views) {
      const opt = document.createElement("option");
      opt.value = view.id;
      opt.textContent = view.name;
      select.append(opt);
    }
    const keep = views.find((v) => v.id === select.value) ?? views[0];
    if (keep) select.value = keep.id;
  }

  private cycleView(step: number) {
    const views = this.playViews();
    const n = views.length;
    if (n === 0) return;
    this.viewIndex = (this.viewIndex + step + n) % n;
    this.snapView(views[this.viewIndex]);
  }

  private snapAerial() {
    this.snapView(TOWN_VIEWS[0]);
  }

  private snapView(view: TownView) {
    if (this.driving) this.setDriving(false);
    this.viewIndex = Math.max(0, this.playViews().findIndex((v) => v.id === view.id));
    if (this.viewSelect) this.viewSelect.value = view.id;
    this.aerialBtn?.classList.toggle("is-on", !!view.aerial);
    if (view.aerial) {
      const lat = this.playMode === "plan" ? PORTSEA_CENTER_LAT : view.lat;
      const lon = this.playMode === "plan" ? PORTSEA_CENTER_LON : view.lon;
      const { x, y: z } = osmLocal(lat, lon);
      const target = new THREE.Vector3(x, 0, z);
      this.mapScene?.localToWorld(target);
      target.y = this.sampleGround(target.x, target.z) ?? 0;
      const height = this.playMode === "plan" ? this.aerialHeight : view.height || this.aerialHeight;
      this.controls.target.copy(target);
      this.camera.position.set(target.x, height, target.z + 1);
      this.camera.up.set(0, 1, 0);
      this.camera.near = 2;
      this.camera.updateProjectionMatrix();
      this.controls.update();
      this.canvas.focus();
      return;
    }
    if (!this.mapScene) return;
    const { x, y: z } = osmLocal(view.lat, view.lon);
    const rad = (view.from * Math.PI) / 180;
    const probe = new THREE.Vector3(x, 40, z);
    this.mapScene.localToWorld(probe);
    const ground = this.sampleGround(probe.x, probe.z) ?? 4;
    const target = new THREE.Vector3(x, 0, z);
    const cam = new THREE.Vector3(
      x + Math.sin(rad) * view.dist,
      0,
      z + Math.cos(rad) * view.dist,
    );
    this.mapScene.localToWorld(target);
    this.mapScene.localToWorld(cam);
    target.y = ground + (view.look ?? 6);
    cam.y = ground + view.height;
    this.controls.target.copy(target);
    this.camera.position.copy(cam);
    this.camera.up.set(0, 1, 0);
    this.controls.minDistance = CAM_MIN_DIST;
    this.controls.update();
    this.canvas.focus();
  }

  private zoomToPoint = (e: MouseEvent) => {
    if (this.driving || this.builder?.ownsLeftClick()) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    this.pickNdc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.pickRay.setFromCamera(this.pickNdc, this.camera);
    if (!this.pickRay.ray.intersectPlane(this.groundPlane, this.pickHit)) return;
    this.camera.position.lerp(this.pickHit, 0.42);
    this.controls.target.lerp(this.pickHit, 0.42);
    this.controls.target.y = 0;
    this.syncTerrainLimits();
    this.controls.update();
    this.liftCameraOffTerrain();
    this.clampLookAt();
  };

  private setLookBounds() {
    if (this.playMode === "plan" && this.mapScene) {
      const sw = osmLocal(PORTSEA_SOUTH, PORTSEA_WEST);
      const ne = osmLocal(PORTSEA_NORTH, PORTSEA_EAST);
      const a = new THREE.Vector3(sw.x, 0, sw.y);
      const b = new THREE.Vector3(ne.x, 0, ne.y);
      this.mapScene.localToWorld(a);
      this.mapScene.localToWorld(b);
      this.lookBounds.min.set(Math.min(a.x, b.x), -1e6, Math.min(a.z, b.z));
      this.lookBounds.max.set(Math.max(a.x, b.x), 1e6, Math.max(a.z, b.z));
      this.mapSpanX = this.lookBounds.max.x - this.lookBounds.min.x;
      this.mapSpanZ = this.lookBounds.max.z - this.lookBounds.min.z;
      this.lookReady = true;
      return;
    }
    const terrain = this.layerMeshes.get("terrain");
    if (terrain) this.lookBounds.setFromObject(terrain);
    else if (this.mapScene) this.lookBounds.setFromObject(this.mapScene);
    else return;
    const spanX = this.lookBounds.max.x - this.lookBounds.min.x;
    const spanZ = this.lookBounds.max.z - this.lookBounds.min.z;
    this.lookBounds.min.x -= spanX * 0.06;
    this.lookBounds.max.x += spanX * 0.06;
    this.lookBounds.min.z -= spanZ * 0.06;
    this.lookBounds.max.z += spanZ * 0.06;
    this.lookReady = true;
  }

  private fitHeight() {
    if (this.mapSpanX < 1 || this.mapSpanZ < 1) return this.aerialHeight;
    const vHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    const hHalf = vHalf * Math.max(0.5, this.camera.aspect);
    return Math.max(this.mapSpanZ * 0.5 / vHalf, this.mapSpanX * 0.5 / hHalf) * 1.12;
  }

  private clearMapClip() {
    this.renderer.localClippingEnabled = false;
    this.mapRoot.traverse((o) => {
      const obj = o as THREE.Mesh & { isLine?: boolean };
      if (!obj.isMesh && !obj.isLine) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        mat.clippingPlanes = [];
        mat.clipShadows = false;
      }
    });
  }

  private applyZoomLimit() {
    if (this.mapSpanX < 1 || this.mapSpanZ < 1) return;
    const vHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    const hHalf = vHalf * Math.max(0.5, this.camera.aspect);
    const fit = Math.max(this.mapSpanZ * 0.5 / vHalf, this.mapSpanX * 0.5 / hHalf);
    this.controls.maxDistance = fit * 1.12;
    const dist = this.camera.position.distanceTo(this.controls.target);
    if (dist > this.controls.maxDistance && dist > 1) {
      this.camera.position.lerp(this.controls.target, 1 - this.controls.maxDistance / dist);
    }
  }

  private navDist() {
    return Math.max(1, this.camera.position.distanceTo(this.controls.target));
  }

  private syncNavSpeed() {
    const dist = this.navDist();
    this.controls.panSpeed = NAV_PAN_SPEED * Math.max(1, NAV_PAN_REF / dist);
    this.controls.zoomSpeed = NAV_ZOOM_SPEED * Math.max(1, Math.min(2.8, NAV_ZOOM_REF / dist));
  }

  private bindMapPan() {
    const orbit = this.controls as OrbitNav;
    const fallback = orbit._pan.bind(orbit);
    orbit._pan = (deltaX, deltaY) => {
      if (this.panAlongGround(orbit)) return;
      fallback(deltaX, deltaY);
    };
    const panning = (state: number) =>
      state === NAV_ORBIT_PAN || state === NAV_ORBIT_TOUCH_PAN || state === NAV_ORBIT_TOUCH_DOLLY_PAN;
    this.controls.addEventListener("start", () => {
      if (panning(orbit._state)) this.controls.enableDamping = false;
    });
    this.controls.addEventListener("end", () => {
      this.controls.enableDamping = true;
    });
  }

  private panAlongGround(orbit: OrbitNav) {
    const start = orbit._panStart;
    const end = orbit._panEnd;
    if (Math.abs(end.x - start.x) + Math.abs(end.y - start.y) < 0.5) return false;
    const rect = this.canvas.getBoundingClientRect();
    if (!this.hitPanPlane(start.x, start.y, rect, this.panFrom)) return false;
    if (!this.hitPanPlane(end.x, end.y, rect, this.panNow)) return false;
    let dx = this.panFrom.x - this.panNow.x;
    let dz = this.panFrom.z - this.panNow.z;
    const span = Math.hypot(dx, dz);
    const max = Math.max(120, this.navDist() * 10);
    if (span > max) {
      const s = max / span;
      dx *= s;
      dz *= s;
    }
    orbit._panOffset.x += dx;
    orbit._panOffset.z += dz;
    return true;
  }

  private hitPanPlane(clientX: number, clientY: number, rect: DOMRect, out: THREE.Vector3) {
    if (rect.width < 1 || rect.height < 1) return false;
    this.pickNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.pickRay.setFromCamera(this.pickNdc, this.camera);
    this.groundPlane.constant = -this.controls.target.y;
    return Boolean(this.pickRay.ray.intersectPlane(this.groundPlane, out));
  }

  private clampLookAt() {
    if (this.driving || !this.lookReady) return;
    const t = this.controls.target;
    const x = THREE.MathUtils.clamp(t.x, this.lookBounds.min.x, this.lookBounds.max.x);
    const z = THREE.MathUtils.clamp(t.z, this.lookBounds.min.z, this.lookBounds.max.z);
    const dx = x - t.x;
    const dz = z - t.z;
    if (dx === 0 && dz === 0) return;
    t.x = x;
    t.z = z;
    this.camera.position.x += dx;
    this.camera.position.z += dz;
  }

  private camBlockers: THREE.Object3D[] = [];

  private gatherCamBlockers() {
    const n = this.groundMeshes.length + this.buildingChunks.length;
    if (this.camBlockers.length !== n) {
      this.camBlockers.length = 0;
      for (const mesh of this.groundMeshes) this.camBlockers.push(mesh);
      for (const mesh of this.buildingChunks) this.camBlockers.push(mesh);
    }
    return this.camBlockers;
  }

  private sampleGroundHigh(x: number, z: number): number | null {
    const blockers = this.gatherCamBlockers();
    if (blockers.length === 0) return null;
    this.driveOrigin.set(x, 400, z);
    this.driveRay.set(this.driveOrigin, this.driveDown);
    this.driveRay.near = 0;
    this.driveRay.far = 480;
    const hit = this.driveRay.intersectObjects(blockers, false)[0];
    return hit ? hit.point.y : null;
  }

  private cameraMinY() {
    const p = this.camera.position;
    let ground = this.sampleGroundHigh(p.x, p.z) ?? Number.NEGATIVE_INFINITY;
    const span = 28;
    ground = Math.max(
      ground,
      this.sampleGroundHigh(p.x + span, p.z) ?? Number.NEGATIVE_INFINITY,
      this.sampleGroundHigh(p.x - span, p.z) ?? Number.NEGATIVE_INFINITY,
      this.sampleGroundHigh(p.x, p.z + span) ?? Number.NEGATIVE_INFINITY,
      this.sampleGroundHigh(p.x, p.z - span) ?? Number.NEGATIVE_INFINITY,
    );
    if (!Number.isFinite(ground)) ground = 0;
    return Math.max(ground, 0) + CAM_CLEAR;
  }

  private syncTerrainLimits() {
    if (this.driving) return;
    const minY = this.cameraMinY();
    const need = minY - this.controls.target.y;
    const dist = this.navDist();
    if (need <= 0.5) {
      this.controls.maxPolarAngle = CAM_MAX_TILT;
      this.controls.minDistance = CAM_MIN_DIST;
      return;
    }
    if (need >= dist * 0.92) {
      this.controls.minDistance = need / 0.92;
      this.controls.maxPolarAngle = Math.min(CAM_MAX_TILT, 0.32);
      return;
    }
    this.controls.maxPolarAngle = Math.min(CAM_MAX_TILT, Math.acos(need / dist));
    this.controls.minDistance = Math.max(
      CAM_MIN_DIST,
      need / Math.max(Math.cos(this.controls.getPolarAngle()), 0.42),
    );
  }

  private liftCameraOffTerrain() {
    if (this.driving) return;
    const minY = this.cameraMinY();
    const cam = this.camera.position;
    const target = this.controls.target;
    this.camOffset.copy(cam).sub(target);
    const needY = minY - target.y;
    if (this.camOffset.y < needY - 0.05) {
      if (this.camOffset.y > 0.35) {
        this.camOffset.multiplyScalar(needY / this.camOffset.y);
        cam.copy(target).add(this.camOffset);
      } else {
        cam.y = minY;
        this.camOffset.copy(cam).sub(target);
      }
      this.controls.minDistance = Math.max(this.controls.minDistance, this.camOffset.length());
    }
    const blockers = this.gatherCamBlockers();
    if (blockers.length === 0) return;
    this.camForward.copy(target).sub(cam);
    const look = this.camForward.length();
    if (look < 2) return;
    this.camForward.multiplyScalar(1 / look);
    this.driveRay.set(cam, this.camForward);
    this.driveRay.near = 0.2;
    this.driveRay.far = Math.min(look, 60);
    const hit = this.driveRay.intersectObjects(blockers, false)[0];
    if (!hit || hit.distance >= 8) return;
    cam.addScaledVector(this.camForward, -(8 - hit.distance));
    if (cam.y < minY) cam.y = minY;
  }

  private bindFilters() {
    const panel = document.getElementById("map-filters");
    if (!panel) return;
    panel.addEventListener("change", (e) => {
      const input = e.target as HTMLInputElement | null;
      const key = input?.dataset.filter as keyof MapFilters | undefined;
      if (!input || !key || !(key in this.filters)) return;
      this.filters[key] = input.checked;
      this.applyFilters();
    });
  }

  private hidingGround() {
    return Boolean(this.builder && this.builder.overlay !== "none");
  }

  private applyFilters() {
    const strip = this.hidingGround();
    const showBuildings = this.filters.buildings && !strip;
    const showRoads = this.filters.roads;
    const showRails = this.filters.rails;
    const showVeg = this.filters.vegetation && !strip;
    const showPower = this.filters.power && !strip;
    const showTrains = this.filters.trains;
    const showShips = this.filters.ships;
    const buildings = this.layerMeshes.get("buildings");
    const roads = this.layerMeshes.get("roads");
    const rails = this.layerMeshes.get("rails");
    if (buildings) buildings.visible = showBuildings;
    if (roads) roads.visible = showRoads;
    for (const extra of this.roadDecor) extra.visible = showRoads;
    if (rails) rails.visible = showRails;
    for (const extra of this.railDecor) extra.visible = showRails;
    if (this.spinnaker) this.spinnaker.visible = showBuildings;
    if (this.forts) this.forts.visible = showBuildings;
    if (this.vegetation) this.vegetation.visible = showVeg;
    if (this.groundCover) this.groundCover.visible = showVeg;
    if (this.landmarks) this.landmarks.visible = showBuildings;
    if (this.harbour) this.harbour.group.visible = showShips;
    if (this.harbourKit) this.harbourKit.visible = showShips;
    if (this.powerKit) this.powerKit.visible = showPower;
    for (const extra of this.powerDecor) extra.visible = showPower;
    if (this.trains) this.trains.group.visible = showTrains;
    this.militia?.setVisible((this.filters.militia || this.battling) && this.playMode === "plan");
    if (this.furnitureKit) this.furnitureKit.visible = !strip;
    if (this.barrierKit) this.barrierKit.visible = !strip;
    this.updateSun();
    this.updateLabels();
    this.refreshCredits({
      buildings: showBuildings,
      vegetation: showVeg,
      ships: showShips,
      trains: showTrains,
    });
  }

  private bindSources() {
    const credit = document.getElementById("map-credit");
    const dialog = document.getElementById("sources") as HTMLDialogElement | null;
    const mapList = document.getElementById("sources-map");
    const overlayList = document.getElementById("sources-overlays");
    if (!dialog) return;
    if (mapList) {
      mapList.replaceChildren(...DATA_SOURCES.filter((s) => s.group === "map").map(sourceRow));
    }
    if (overlayList) {
      overlayList.replaceChildren(...DATA_SOURCES.filter((s) => s.group === "overlay").map(sourceRow));
    }
    const toggle = () => {
      if (dialog.open) dialog.close();
      else {
        dialog.showModal();
        document.getElementById("sources-title")?.focus();
      }
    };
    credit?.addEventListener("click", toggle);
    dialog.querySelector("[data-close='sources']")?.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close();
    });
  }

  private refreshCredits(on: { buildings: boolean; vegetation: boolean; ships: boolean; trains: boolean }) {
    const el = document.getElementById("map-credit-text") ?? document.getElementById("map-credit");
    if (!el) return;
    const bits: Array<{ label: string; href: string; name: string; after?: string }> = [
      {
        label: "Map data",
        href: "https://www.openstreetmap.org/copyright",
        name: "© OpenStreetMap",
        after: "contributors",
      },
    ];
    const ogl = "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/";
    if (on.buildings) {
      bits.push({
        label: "buildings",
        href: "https://github.com/microsoft/GlobalMLBuildingFootprints",
        name: "© Microsoft",
      });
    }
    if (on.vegetation) {
      bits.push({ label: "canopy", href: ogl, name: "© Environment Agency" });
    }
    if (on.ships) {
      bits.push({ label: "AIS", href: ogl, name: "© MCA", after: "(OGL)" });
    }
    if (on.trains) {
      bits.push({
        label: "trains",
        href: "https://www.nationalrail.co.uk/developers/darwin-data-feeds/",
        name: "© National Rail Enquiries",
        after: "Darwin",
      });
    }
    const overlay = this.builder?.overlay ?? "none";
    const pollution = this.builder?.pollutionLayer ?? "no2";
    if (overlay === "value") {
      bits.push({
        label: "prices",
        href: "https://www.gov.uk/government/statistical-data-sets/price-paid-data-downloads",
        name: "© HM Land Registry",
      });
      bits.push({
        label: "land values",
        href: "https://www.gov.uk/government/publications/land-value-estimates-for-policy-appraisal-2023",
        name: "© MHCLG",
      });
    } else if (overlay === "traffic") {
      bits.push({
        label: "traffic",
        href: "https://roadtraffic.dft.gov.uk/local-authorities/E06000044",
        name: "© DfT",
      });
      bits.push({
        label: "congestion",
        href: "https://www.gov.uk/government/statistical-data-sets/average-speed-delay-and-reliability-of-travel-times-cgn",
        name: "© DfT CGN",
      });
    } else if (overlay === "density") {
      bits.push({
        label: "population",
        href: "https://www.nomisweb.co.uk/datasets/c2021ts006",
        name: "© ONS",
      });
    } else if (overlay === "crime") {
      bits.push({ label: "crime", href: "https://data.police.uk/", name: "© police.uk" });
    } else if (overlay === "pollution") {
      if (pollution !== "noise") {
        bits.push({
          label: "air",
          href: "https://uk-air.defra.gov.uk/data/pcm-data",
          name: "© Defra UK-AIR",
        });
      }
      if (pollution === "noise") {
        bits.push({
          label: "noise",
          href: "https://www.data.gov.uk/dataset/38b1444f-47a0-42ca-a358-0d145fcf7d5c/road-noise-all-metrics-england-round-4",
          name: "© Defra",
        });
      }
    } else if (overlay === "flood") {
      bits.push({
        label: "flood",
        href: "https://www.data.gov.uk/dataset/bad1991f-6ac9-41aa-b0fd-26b7266f511d/risk-of-flooding-from-rivers-and-sea",
        name: "© Environment Agency",
      });
    } else if (overlay === "imd") {
      bits.push({
        label: "deprivation",
        href: "https://www.gov.uk/government/statistics/english-indices-of-deprivation-2025",
        name: "© MHCLG",
      });
    } else if (overlay === "broadband") {
      bits.push({
        label: "broadband",
        href: "https://www.ofcom.org.uk/phones-and-broadband/coverage-and-speeds/connected-nations-20252/data-downloads-2025",
        name: "© Ofcom",
      });
    } else if (overlay === "speeds") {
      bits.push({
        label: "speeds",
        href: "https://www.ofcom.org.uk/phones-and-broadband/coverage-and-speeds/connected-nations-2023/data-downloads",
        name: "© Ofcom",
      });
    } else if (overlay === "masts") {
      bits.push({
        label: "masts",
        href: "https://www.ofcom.org.uk/spectrum/frequencies/wtr",
        name: "© Ofcom WTR",
      });
      bits.push({
        label: "cells",
        href: "https://opencellid.org/",
        name: "© OpenCelliD",
        after: "(OGL / CC-BY-SA)",
      });
    } else if (overlay === "defence") {
      bits.push({
        label: "militia ground",
        href: "https://www.openstreetmap.org/copyright",
        name: "© OpenStreetMap",
        after: "contributors",
      });
    } else if (overlay === "morale") {
      bits.push({
        label: "population",
        href: "https://www.nomisweb.co.uk/datasets/c2021ts006",
        name: "© ONS",
      });
      bits.push({ label: "crime", href: "https://data.police.uk/", name: "© police.uk" });
      bits.push({
        label: "deprivation",
        href: "https://www.gov.uk/government/statistics/english-indices-of-deprivation-2025",
        name: "© MHCLG",
      });
      bits.push({
        label: "air",
        href: "https://uk-air.defra.gov.uk/data/pcm-data",
        name: "© Defra UK-AIR",
      });
      bits.push({
        label: "flood",
        href: "https://www.data.gov.uk/dataset/bad1991f-6ac9-41aa-b0fd-26b7266f511d/risk-of-flooding-from-rivers-and-sea",
        name: "© Environment Agency",
      });
    }
    el.textContent = bits
      .map((bit) => `${bit.label} ${bit.name}${bit.after ? ` ${bit.after}` : ""}`)
      .join(" · ");
    const used = new Set<SourceUse>(["osm", "terrain"]);
    if (on.buildings) used.add("buildings");
    if (on.vegetation) used.add("vegetation");
    if (on.ships) used.add("ships");
    if (on.trains) used.add("trains");
    if (overlay === "density") used.add("density");
    if (overlay === "value") used.add("value");
    if (overlay === "traffic") used.add("traffic");
    if (overlay === "crime") used.add("crime");
    if (overlay === "pollution" && pollution === "noise") used.add("pollution-noise");
    else if (overlay === "pollution") used.add("pollution-air");
    if (overlay === "flood") used.add("flood");
    if (overlay === "imd") used.add("imd");
    if (overlay === "broadband") used.add("broadband");
    if (overlay === "speeds") used.add("speeds");
    if (overlay === "masts") used.add("masts");
    if (overlay === "morale") {
      used.add("density");
      used.add("crime");
      used.add("imd");
      used.add("pollution-air");
      used.add("flood");
    }
    for (const row of document.querySelectorAll<HTMLElement>("[data-source]")) {
      row.classList.toggle("is-used", used.has(row.dataset.source as SourceUse));
    }
  }

  private async placeBuilder() {
    const terrain = this.layerMeshes.get("terrain");
    const buildings = this.layerMeshes.get("buildings");
    const chunks = buildings instanceof THREE.Group ? (buildings.children as THREE.Mesh[]) : this.buildingChunks;
    if (!this.mapScene || !(terrain instanceof THREE.Mesh)) return;
    try {
      const builder = new CityBuilder(this.mapScene, terrain, chunks, this.camera, this.canvas);
      builder.onChange = () => {
        this.syncPlanControls();
        this.applyFilters();
        this.refreshCensus();
        this.syncStatusBar();
      };
      await builder.load();
      this.builder = builder;
      this.placeMilitia();
      this.refreshCensus();
      this.syncStatusBar();
      if (this.layersOpen || this.peopleOpen || this.defenceOpen) this.setPlanning(true);
    } catch (err) {
      console.warn("Planning office failed to load:", err);
    }
  }

  private placeMilitia() {
    if (!this.mapScene || !this.builder) return;
    try {
      const force = new MilitiaForce();
      force.load(
        this.mapScene,
        this.builder,
        this.harbour,
        (x, z) => this.sampleGround(x, z),
      );
      this.militia = force;
      this.simMilitia = Math.max(0, force.count - this.outCount());
      force.setVisible(this.filters.militia && this.playMode === "plan");
      this.defence.sync();
    } catch (err) {
      console.warn("Militia failed to load:", err);
    }
  }

  private syncHudChrome() {
    const mapDock = document.getElementById("dock-map");
    const layerDock = document.getElementById("dock-layers");
    const peopleDock = document.getElementById("dock-people");
    const defenceDock = document.getElementById("dock-defence");
    const offenceDock = document.getElementById("dock-offence");
    const diplomacyDock = document.getElementById("dock-diplomacy");
    const mapTab = document.getElementById("tab-map");
    const layerTab = document.getElementById("tab-layers");
    const peopleTab = document.getElementById("tab-people");
    const defenceTab = document.getElementById("tab-defence");
    const offenceTab = document.getElementById("tab-offence");
    const diplomacyTab = document.getElementById("tab-diplomacy");
    mapDock?.classList.toggle("is-away", !this.mapOpen);
    layerDock?.classList.toggle("is-away", !this.layersOpen);
    peopleDock?.classList.toggle("is-away", !this.peopleOpen);
    defenceDock?.classList.toggle("is-away", !this.defenceOpen);
    offenceDock?.classList.toggle("is-away", !this.offenceOpen);
    diplomacyDock?.classList.toggle("is-away", !this.diplomacyOpen);
    document.body.classList.toggle("is-map", this.mapOpen);
    document.body.classList.toggle("is-layers", this.layersOpen);
    document.body.classList.toggle("is-people", this.peopleOpen);
    document.body.classList.toggle("is-defence", this.defenceOpen);
    document.body.classList.toggle("is-offence", this.offenceOpen);
    document.body.classList.toggle("is-diplomacy", this.diplomacyOpen);
    mapTab?.classList.toggle("is-on", this.mapOpen);
    layerTab?.classList.toggle("is-on", this.layersOpen);
    peopleTab?.classList.toggle("is-on", this.peopleOpen);
    defenceTab?.classList.toggle("is-on", this.defenceOpen);
    offenceTab?.classList.toggle("is-on", this.offenceOpen);
    diplomacyTab?.classList.toggle("is-on", this.diplomacyOpen);
    mapTab?.setAttribute("aria-pressed", String(this.mapOpen));
    layerTab?.setAttribute("aria-pressed", String(this.layersOpen));
    peopleTab?.setAttribute("aria-pressed", String(this.peopleOpen));
    defenceTab?.setAttribute("aria-pressed", String(this.defenceOpen));
    offenceTab?.setAttribute("aria-pressed", String(this.offenceOpen));
    diplomacyTab?.setAttribute("aria-pressed", String(this.diplomacyOpen));
  }

  private setPaused(on: boolean) {
    if (this.playMode !== "plan") on = false;
    this.paused = on;
    document.body.classList.toggle("is-paused", on);
    const btn = document.getElementById("sim-pause");
    btn?.classList.toggle("is-on", on);
    btn?.setAttribute("aria-pressed", String(on));
    const label = document.getElementById("sim-pause-label");
    if (label) label.textContent = on ? "Paused" : "Run";
  }

  private setMapOpen(on: boolean) {
    if (on && this.battling) return;
    this.mapOpen = on;
    if (on) {
      this.peopleOpen = false;
      this.defenceOpen = false;
      this.offenceOpen = false;
      this.diplomacyOpen = false;
    }
    this.syncHudChrome();
    this.setPlanning(this.layersOpen || this.peopleOpen || this.defenceOpen);
    if (!this.defenceOpen && !this.layersOpen && this.builder?.overlay === "defence") {
      this.builder.setOverlay("none");
    }
    this.canvas.focus();
  }

  private setLayersOpen(on: boolean) {
    if (on && this.battling) return;
    if (on && this.driving) this.setDriving(false);
    this.layersOpen = on;
    this.syncHudChrome();
    this.setPlanning(this.layersOpen || this.peopleOpen || this.defenceOpen);
    this.canvas.focus();
  }

  private setPeopleOpen(on: boolean) {
    if (on && this.battling) return;
    if (on && this.driving) this.setDriving(false);
    this.peopleOpen = on;
    if (on) {
      this.mapOpen = false;
      this.defenceOpen = false;
      this.offenceOpen = false;
      this.diplomacyOpen = false;
    }
    this.syncHudChrome();
    this.setPlanning(this.layersOpen || this.peopleOpen || this.defenceOpen);
    this.canvas.focus();
  }

  private setDefenceOpen(on: boolean) {
    if (on && this.battling) return;
    if (on && this.driving) this.setDriving(false);
    this.defenceOpen = on;
    if (on) {
      this.mapOpen = false;
      this.peopleOpen = false;
      this.offenceOpen = false;
      this.diplomacyOpen = false;
      this.layersOpen = false;
      this.snapAerial();
      this.defence.sync();
    }
    this.syncHudChrome();
    this.setPlanning(this.layersOpen || this.peopleOpen || this.defenceOpen);
    if (on) this.builder?.beginDefenceGround();
    else if (this.builder?.overlay === "defence") this.builder.setOverlay("none");
    this.canvas.focus();
  }

  private setOffenceOpen(on: boolean) {
    if (on && this.battling) return;
    if (on && this.driving) this.setDriving(false);
    this.offenceOpen = on;
    if (on) {
      this.mapOpen = false;
      this.peopleOpen = false;
      this.defenceOpen = false;
      this.diplomacyOpen = false;
      this.defence.sync();
    }
    this.syncHudChrome();
    this.setPlanning(this.layersOpen || this.peopleOpen || this.defenceOpen);
    if (!this.defenceOpen && !this.layersOpen && this.builder?.overlay === "defence") {
      this.builder.setOverlay("none");
    }
    this.canvas.focus();
  }

  private setDiplomacyOpen(on: boolean) {
    if (on && this.battling) return;
    if (on && this.driving) this.setDriving(false);
    this.diplomacyOpen = on;
    if (on) {
      this.mapOpen = false;
      this.peopleOpen = false;
      this.defenceOpen = false;
      this.offenceOpen = false;
      this.diplo.sync();
    }
    this.syncHudChrome();
    this.setPlanning(this.layersOpen || this.peopleOpen || this.defenceOpen);
    if (!this.defenceOpen && !this.layersOpen && this.builder?.overlay === "defence") {
      this.builder.setOverlay("none");
    }
    this.canvas.focus();
  }

  private setPlanning(on: boolean) {
    if (!this.builder) return;
    if (on && this.driving) this.setDriving(false);
    this.builder.setActive(on);
    this.syncPlanControls();
    this.canvas.focus();
  }

  private syncPlanControls() {
    const paint = Boolean(this.builder?.ownsLeftClick());
    this.controls.mouseButtons.LEFT = paint ? (-1 as THREE.MOUSE) : THREE.MOUSE.PAN;
  }

  private handlePlanKey(e: KeyboardEvent): boolean {
    const builder = this.builder;
    if (!builder || e.repeat || this.driving || this.battling) return false;
    const tools: Record<string, BuilderTool> = {
      Digit1: "residential",
      Digit2: "commercial",
      Digit3: "industrial",
      Digit4: "defence",
      Digit5: "park",
      Digit6: "civic",
      Digit7: "harbour",
      Digit8: "utilities",
      Digit9: "cultural",
      Digit0: "query",
    };
    const tool = tools[e.code];
    if (tool) {
      if (tool === "defence" && this.defenceOpen) {
        this.setPlanning(true);
        builder.setDefenceTool("defence");
        return true;
      }
      if (tool !== "query") this.setLayersOpen(true);
      this.setPlanning(true);
      builder.setTool(tool);
      return true;
    }
    if (e.code === "Minus") {
      builder.setBrush(builder.brush - 1);
      return true;
    }
    if (e.code === "Equal") {
      builder.setBrush(builder.brush + 1);
      return true;
    }
    return false;
  }

  private onPlanPointer = (e: PointerEvent) => {
    const builder = this.builder;
    if (!builder?.active) return;
    if (e.type === "pointerdown" && e.button !== 0) return;
    const phase =
      e.type === "pointerdown" ? "down"
      : e.type === "pointerup" || e.type === "pointerleave" ? "up"
      : builder.ownsLeftClick() && e.buttons & 1 ? "move"
      : "hover";
    if (phase === "down" && builder.ownsLeftClick()) {
      this.canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    }
    builder.pointer(e, phase);
  };

  private setDriving(on: boolean) {
    if (on && this.battling) return;
    if (!this.motor || !this.mapScene) return;
    if (on) {
      this.setPlanning(false);
      this.setMapOpen(false);
      this.setLayersOpen(false);
      this.setPeopleOpen(false);
      this.setDefenceOpen(false);
      this.setOffenceOpen(false);
      this.setDiplomacyOpen(false);
    } else {
      this.driveHold.clear();
      this.drivePointers.clear();
      document.getElementById("drive-pad")?.querySelectorAll(".is-held").forEach((el) => el.classList.remove("is-held"));
    }
    this.driving = on;
    this.motor.group.visible = on;
    this.controls.enabled = !on;
    document.body.classList.toggle("is-driving", on);
    if (this.driveBtn) {
      this.driveBtn.classList.toggle("is-on", on);
      this.driveBtn.setAttribute("aria-pressed", String(on));
    }
    if (this.hintEl) this.hintEl.textContent = on ? this.driveHint : this.mapHint;
    if (this.speedo) this.speedo.hidden = !on;
    if (this.minimapEl) this.minimapEl.hidden = !on;
    this.camera.near = on ? 0.45 : 2;
    this.camera.updateProjectionMatrix();

    if (on) {
      const spawn = this.nearestRoad(this.controls.target.x, this.controls.target.z);
      const ground = spawn.y;
      this.camera.getWorldDirection(this.camForward);
      this.camForward.y = 0;
      if (this.camForward.lengthSq() < 0.04) {
        this.camForward.set(spawn.x - this.camera.position.x, 0, spawn.z - this.camera.position.z);
      }
      if (this.camForward.lengthSq() < 1e-6) this.camForward.set(0, 0, 1);
      this.camForward.normalize();
      const heading = Math.atan2(this.camForward.x, this.camForward.z);
      this.motor.place(spawn.x, ground, spawn.z, heading);
      this.motor.forward(this.driveFwd);
      this.camLagFwd.copy(this.driveFwd);
      this.camBoom = 9.2;
      this.followMotor(this.motor.position, this.nearbyChunks(spawn.x, spawn.z, 90), 0, true);
      this.controls.target.set(spawn.x, ground, spawn.z);
    } else {
      const p = this.motor.position;
      this.controls.target.set(p.x, p.y, p.z);
      this.camera.position.set(p.x, p.y + 80, p.z + 40);
      this.camera.fov = 60;
      this.camera.updateProjectionMatrix();
      this.controls.update();
    }
    this.canvas.focus();
  }

  private async placeSpinnaker(loader: GLTFLoader, labels: MapLabel[]) {
    if (!this.mapScene) return;
    try {
      const gltf = await loader.loadAsync("./models/spinnaker-tower.glb?v=leaf4");
      const tower = gltf.scene;
      tower.name = "spinnaker";
      const { x, y: z } = osmLocal(50.795617, -1.108572);
      this.mapScene.updateWorldMatrix(true, false);
      const probe = new THREE.Vector3(x, 40, z);
      this.mapScene.localToWorld(probe);
      const ground = this.sampleGround(probe.x, probe.z);
      const at = new THREE.Vector3(x, 0, z);
      if (ground !== null) {
        at.set(probe.x, ground, probe.z);
        this.mapScene.worldToLocal(at);
      }
      tower.position.copy(at);
      tower.rotation.y = 0.22;
      tower.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.geometry.computeBoundingSphere();
        mesh.geometry.computeBoundsTree();
        this.buildingChunks.push(mesh);
      });
      this.mapScene.add(tower);
      this.spinnaker = tower;
      labels.push({ kind: "building", name: "Spinnaker Tower", x: at.x, y: at.y + 175, z: at.z });
    } catch (err) {
      console.warn("Spinnaker Tower failed to load:", err);
    }
  }

  private async placeForts(loader: GLTFLoader, labels: MapLabel[]) {
    if (!this.mapScene) return;
    try {
      this.forts = await addSeaForts(loader, this.mapScene, labels);
    } catch (err) {
      console.warn("Sea forts failed to load:", err);
    }
  }

  private async placeVegetation(loader: GLTFLoader) {
    if (!this.mapScene) return;
    try {
      const planted = await addVegetation(
        loader,
        this.mapScene,
        (x, z) => this.sampleGround(x, z),
        (x, z) => this.onCarriage(x, z),
      );
      this.vegetation = planted.trees;
      this.groundCover = planted.cover;
    } catch (err) {
      console.warn("Vegetation failed to load:", err);
    }
  }

  private async placePlaces(loader: GLTFLoader, labels: MapLabel[]) {
    if (!this.mapScene || !this.groundCover) return;
    try {
      this.landmarks = await addPlaces(
        loader,
        this.mapScene,
        (x, z) => this.sampleGround(x, z),
        this.groundCover,
        labels,
      );
    } catch (err) {
      console.warn("Places failed to load:", err);
    }
  }

  private async placeHarbourKit(loader: GLTFLoader, labels: MapLabel[]) {
    if (!this.mapScene) return;
    try {
      this.harbourKit = await addHarbourKit(loader, this.mapScene, (x, z) => this.sampleGround(x, z), labels);
    } catch (err) {
      console.warn("Harbour kit failed to load:", err);
    }
  }

  private async placePowerKit(loader: GLTFLoader, labels: MapLabel[]) {
    if (!this.mapScene) return;
    try {
      this.powerKit = await addPowerKit(loader, this.mapScene, (x, z) => this.sampleGround(x, z), labels);
    } catch (err) {
      console.warn("Power kit failed to load:", err);
    }
  }

  private async placeBarrierKit(loader: GLTFLoader) {
    if (!this.mapScene) return;
    try {
      this.barrierKit = await addBarrierKit(loader, this.mapScene);
      this.barrierKit.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) this.barrierChunks.push(mesh);
      });
    } catch (err) {
      console.warn("Barrier kit failed to load:", err);
    }
  }

  private async placeFurnitureKit(loader: GLTFLoader) {
    if (!this.mapScene) return;
    try {
      this.furnitureKit = await addFurnitureKit(
        loader,
        this.mapScene,
        (x, z) => this.sampleGround(x, z),
        (x, z) => this.onCarriage(x, z),
      );
      this.furnitureKit.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) this.barrierChunks.push(mesh);
      });
    } catch (err) {
      console.warn("Street furniture failed to load:", err);
    }
  }

  private updateBarriers() {
    if (this.hidingGround()) {
      for (const chunk of this.barrierChunks) chunk.visible = false;
      return;
    }
    const near = this.camera.position.distanceTo(this.controls.target) < BARRIER_VIEW;
    const tx = this.controls.target.x;
    const tz = this.controls.target.z;
    for (const chunk of this.barrierChunks) {
      if (!near) {
        chunk.visible = false;
        continue;
      }
      const mesh = chunk as THREE.Mesh;
      const sphere = mesh.geometry?.boundingSphere;
      if (typeof chunk.userData.cellX === "number") {
        this.chunkCenter.set(chunk.userData.cellX, 0, chunk.userData.cellZ);
        this.mapScene?.localToWorld(this.chunkCenter);
      } else if (sphere) {
        this.chunkCenter.copy(sphere.center);
        mesh.localToWorld(this.chunkCenter);
      } else {
        chunk.visible = false;
        continue;
      }
      const reach = sphere?.radius ?? 55;
      chunk.visible = Math.hypot(this.chunkCenter.x - tx, this.chunkCenter.z - tz) < BARRIER_REACH + reach;
    }
  }

  private async placeShips(loader: GLTFLoader, labels: MapLabel[]) {
    if (!this.mapScene) return;
    try {
      this.harbour = new HarbourTraffic();
      await this.harbour.load(loader, this.mapScene, (x, z) => this.sampleGround(x, z));
      this.harbour.group.traverse((o) => {
        const name = o.userData?.label as string | undefined;
        if (!name) return;
        labels.push({
          kind: "building",
          name,
          x: o.position.x,
          y: o.position.y + 28,
          z: o.position.z,
        });
      });
    } catch (err) {
      console.warn("Harbour traffic failed to load:", err);
    }
  }

  private async placeTraffic() {
    if (!this.mapScene) return;
    try {
      this.traffic = new RoadTraffic();
      await this.traffic.load(this.mapScene, this.layerMeshes.get("roads") ?? null);
    } catch (err) {
      console.warn("Road traffic failed to load:", err);
    }
  }

  /** DEM verts sit on a 16 m grid, so a peak beside the ballast still pokes through the track. */
  private flattenTerrainUnderRails() {
    const terrain = this.layerMeshes.get("terrain");
    const rails = this.layerMeshes.get("rails");
    if (!(terrain instanceof THREE.Mesh) || !(rails instanceof THREE.Mesh)) return;
    const tPos = terrain.geometry.getAttribute("position");
    const rPos = rails.geometry.getAttribute("position");
    if (!tPos || !rPos) return;

    const cell = 16;
    const inner = 10;
    const reach = 18;
    const smooth = 36;
    const clear = 0.42;
    const maxDip = 2.2;
    const key = (x: number, z: number) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    const bins = new Map<string, number[]>();
    const stride = Math.max(1, Math.floor(rPos.count / 28_000));
    for (let i = 0; i < rPos.count; i += stride) {
      const x = rPos.getX(i);
      const y = rPos.getY(i);
      const z = rPos.getZ(i);
      const k = key(x, z);
      const bin = bins.get(k);
      if (bin) bin.push(x, y, z);
      else bins.set(k, [x, y, z]);
    }
    const ring = Math.ceil(Math.max(reach, smooth) / cell);
    for (let i = 0; i < tPos.count; i++) {
      const x = tPos.getX(i);
      const oldY = tPos.getY(i);
      const z = tPos.getZ(i);
      const cx = Math.floor(x / cell);
      const cz = Math.floor(z / cell);
      let nearest = Infinity;
      let wsum = 0;
      let ysum = 0;
      for (let dz = -ring; dz <= ring; dz++) {
        for (let dx = -ring; dx <= ring; dx++) {
          const bin = bins.get(`${cx + dx},${cz + dz}`);
          if (!bin) continue;
          for (let p = 0; p < bin.length; p += 3) {
            const d = Math.hypot(x - bin[p], z - bin[p + 2]);
            if (d < nearest) nearest = d;
            if (d < smooth) {
              const w = 1 / (1 + d);
              wsum += w;
              ysum += bin[p + 1] * w;
            }
          }
        }
      }
      if (nearest > reach || wsum <= 0) continue;
      const target = ysum / wsum - clear;
      if (Math.abs(oldY - target) > maxDip) continue;
      const fade = nearest <= inner ? 1 : 1 - (nearest - inner) / (reach - inner);
      tPos.setY(i, oldY + (target - oldY) * fade);
    }
    tPos.needsUpdate = true;
    terrain.geometry.computeVertexNormals();
    terrain.geometry.computeBoundingBox();
    terrain.geometry.computeBoundingSphere();
  }

  /** OSM rail ways don't quite meet, and steel/sleeper Y is sampled off the ballast. */
  private dressRailDeck() {
    const ballast = this.layerMeshes.get("rails");
    if (!(ballast instanceof THREE.Mesh)) return;
    fillRibbonGaps(ballast, 8);
    for (const extra of this.railDecor) {
      if (!(extra instanceof THREE.Mesh)) continue;
      if (extra.name === "rail-steel") fillRibbonGaps(extra, 10);
    }
    smoothRibbonY(ballast, 14);
    for (const extra of this.railDecor) {
      if (!(extra instanceof THREE.Mesh)) continue;
      const lift = extra.name === "rail-steel" ? 0.1 : extra.name === "rail-sleepers" ? 0.06 : 0.04;
      drapeOnMesh(extra, ballast, lift);
    }
  }

  private async placeTrains(loader: GLTFLoader, labels: MapLabel[]) {
    if (!this.mapScene) return;
    try {
      this.trains = new RailTraffic();
      await this.trains.load(
        loader,
        this.mapScene,
        (x, z) => this.sampleGround(x, z),
        this.layerMeshes.get("rails"),
      );
      this.trains.group.traverse((o) => {
        const name = o.userData?.label as string | undefined;
        if (!name) return;
        labels.push({
          kind: "building",
          name,
          x: o.position.x,
          y: o.position.y + 8,
          z: o.position.z,
        });
      });
    } catch (err) {
      console.warn("Rail traffic failed to load:", err);
    }
  }

  private nearbyChunks(x: number, z: number, radius: number): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const chunk of this.buildingChunks) {
      const sphere = chunk.geometry.boundingSphere;
      if (!sphere) continue;
      this.chunkCenter.copy(sphere.center);
      chunk.localToWorld(this.chunkCenter);
      if (Math.hypot(this.chunkCenter.x - x, this.chunkCenter.z - z) < radius + sphere.radius) {
        out.push(chunk);
      }
    }
    return out;
  }

  private groundHit = { x: Number.NaN, z: Number.NaN, y: 0, road: false, ok: false };

  private sampleHit(x: number, z: number): { y: number; road: boolean } | null {
    if (this.groundHit.ok && this.groundHit.x === x && this.groundHit.z === z) {
      return this.groundHit;
    }
    if (this.groundMeshes.length === 0) return null;
    this.driveOrigin.set(x, 80, z);
    this.driveRay.set(this.driveOrigin, this.driveDown);
    this.driveRay.near = 0;
    this.driveRay.far = 120;
    const hits = this.driveRay.intersectObjects(this.groundMeshes, false);
    const hit = hits[0];
    if (!hit) {
      this.groundHit.ok = false;
      return null;
    }
    const near = hits.find((h) => h.object.name === "roads" && h.distance <= hit.distance + 0.45);
    const use = near ?? hit;
    const road = use.object.name === "roads" || use.object.name.startsWith("road-");
    this.groundHit = { x, z, y: use.point.y, road, ok: true };
    return this.groundHit;
  }

  private sampleGround(x: number, z: number): number | null {
    return this.sampleHit(x, z)?.y ?? null;
  }

  private onCarriage(x: number, z: number): boolean {
    return this.sampleHit(x, z)?.road ?? false;
  }

  private nearestRoad(x: number, z: number): { x: number; z: number; y: number } {
    const here = this.sampleHit(x, z);
    if (here?.road) return { x, z, y: here.y };
    for (let r = 3; r <= 48; r += 3) {
      const steps = 12 + r * 2;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const px = x + Math.cos(a) * r;
        const pz = z + Math.sin(a) * r;
        const hit = this.sampleHit(px, pz);
        if (hit?.road) return { x: px, z: pz, y: hit.y };
      }
    }
    return { x, z, y: here?.y ?? 0 };
  }

  private bumperNormal(p: THREE.Vector3, fwd: THREE.Vector3, chunks: THREE.Mesh[], reverse: boolean): THREE.Vector3 | null {
    if (chunks.length === 0) return null;
    const sense = reverse ? -1 : 1;
    this.camForward.copy(fwd).multiplyScalar(sense);
    this.camRight.set(this.camForward.z, 0, -this.camForward.x);
    if (this.camRight.lengthSq() < 1e-6) this.camRight.set(1, 0, 0);
    else this.camRight.normalize();
    let best: THREE.Vector3 | null = null;
    let bestD = 2.2;
    for (const side of [0, 0.62, -0.62]) {
      this.driveOrigin.set(p.x, p.y + 0.58, p.z);
      this.driveOrigin.addScaledVector(this.camForward, 1.28);
      this.driveOrigin.addScaledVector(this.camRight, side);
      this.driveRay.set(this.driveOrigin, this.camForward);
      this.driveRay.near = 0.05;
      this.driveRay.far = 1.65;
      const hit = this.driveRay.intersectObjects(chunks, false)[0];
      if (!hit || hit.distance >= bestD) continue;
      bestD = hit.distance;
      this.wallHit.copy(hit.normal ?? this.camForward);
      this.wallHit.y = 0;
      if (this.wallHit.lengthSq() < 1e-4) this.wallHit.copy(this.camForward).multiplyScalar(-1);
      else this.wallHit.normalize();
      if (this.wallHit.dot(this.camForward) > 0) this.wallHit.multiplyScalar(-1);
      best = this.wallHit;
    }
    return best;
  }

  /** How far from `from` toward `to` before a building wall, with a little skin. */
  private boomClearance(from: THREE.Vector3, to: THREE.Vector3, chunks: THREE.Mesh[]): number {
    this.camForward.subVectors(to, from);
    const span = this.camForward.length();
    if (span < 0.08 || chunks.length === 0) return span;
    this.camForward.multiplyScalar(1 / span);
    this.camRight.set(this.camForward.z, 0, -this.camForward.x);
    if (this.camRight.lengthSq() < 1e-6) this.camRight.set(1, 0, 0);
    else this.camRight.normalize();
    let best = span;
    for (const side of [0, 0.42, -0.42]) {
      this.pickHit.copy(from).addScaledVector(this.camRight, side);
      this.driveRay.set(this.pickHit, this.camForward);
      this.driveRay.near = 0.12;
      this.driveRay.far = span;
      const hits = this.driveRay.intersectObjects(chunks, false);
      for (const hit of hits) {
        if (Math.abs(hit.normal?.y ?? 0) > 0.72) continue;
        best = Math.min(best, hit.distance - 0.55);
        break;
      }
    }
    return Math.max(0.35, best);
  }

  private liftOverRoofs(pos: THREE.Vector3, chunks: THREE.Mesh[]) {
    if (chunks.length === 0) return;
    this.camRight.set(0, 1, 0);
    this.driveRay.set(pos, this.camRight);
    this.driveRay.near = 0.15;
    this.driveRay.far = 22;
    const hit = this.driveRay.intersectObjects(chunks, false)[0];
    if (hit && (hit.normal?.y ?? 1) > 0.25) pos.y = hit.point.y + 1.7;
  }

  private followMotor(p: THREE.Vector3, chunks: THREE.Mesh[], dt: number, snap: boolean) {
    const speed = Math.abs(this.motor?.speed ?? 0);
    const BACK = 9.2 + Math.min(5.2, speed * 0.16);
    const HEIGHT = 3.45 + Math.min(1.5, speed * 0.05);
    const look = 4.6 + Math.min(7, speed * 0.2);
    this.labelScratch.copy(p).addScaledVector(this.camLagFwd, look);
    this.labelScratch.y += 1.35;
    this.driveOrigin.copy(p);
    this.driveOrigin.y += 1.35;

    this.camMove.copy(p).addScaledVector(this.camLagFwd, -BACK);
    this.camMove.y = p.y + HEIGHT;
    const walls = this.filters.buildings ? chunks : [];
    const low = this.boomClearance(this.driveOrigin, this.camMove, walls);
    if (walls.length && low < BACK * 0.78) {
      this.chunkCenter.copy(p).addScaledVector(this.driveFwd, -5.2);
      this.chunkCenter.y = p.y + 8.1;
      if (this.boomClearance(this.driveOrigin, this.chunkCenter, walls) > low + 0.45) {
        this.camMove.copy(this.chunkCenter);
      }
    }

    this.camForward.subVectors(this.camMove, this.driveOrigin);
    const span = Math.max(0.001, this.camForward.length());
    this.camForward.multiplyScalar(1 / span);
    const allowed = this.boomClearance(this.driveOrigin, this.camMove, walls);
    const target = THREE.MathUtils.clamp(Math.min(span, allowed), 2.4, span);
    if (snap) this.camBoom = target;
    else {
      const rate = target < this.camBoom - 0.04 ? 18 : 3.5;
      this.camBoom += (target - this.camBoom) * (1 - Math.exp(-rate * dt));
    }
    this.camMove.copy(this.driveOrigin).addScaledVector(this.camForward, this.camBoom);
    this.liftOverRoofs(this.camMove, walls);
    const gy = this.sampleGround(this.camMove.x, this.camMove.z);
    if (gy !== null) this.camMove.y = Math.max(this.camMove.y, gy + 1.15);
    this.driveOrigin.copy(p);
    this.driveOrigin.y += 1.4;

    if (snap) this.camera.position.copy(this.camMove);
    else this.camera.position.lerp(this.camMove, 1 - Math.exp(-5.2 * dt));

    const keep = this.boomClearance(this.driveOrigin, this.camera.position, walls);
    this.camForward.subVectors(this.camera.position, this.driveOrigin);
    const now = this.camForward.length();
    if (now > 0.25 && keep < now - 0.02) {
      this.camForward.multiplyScalar(1 / now);
      this.camera.position.copy(this.driveOrigin).addScaledVector(this.camForward, keep);
    }
    this.liftOverRoofs(this.camera.position, walls);
    this.camera.lookAt(this.labelScratch);
  }

  private updateDrive(dt: number) {
    const motor = this.motor;
    if (!motor) return;
    const k = this.keys;
    const throttle = THREE.MathUtils.clamp(
      Number(k.w || k.ArrowUp) - Number(k.s || k.ArrowDown)
        + Number(this.driveHold.has("accel")) - Number(this.driveHold.has("reverse")),
      -1,
      1,
    );
    const steer = THREE.MathUtils.clamp(
      Number(k.a || k.ArrowLeft) - Number(k.d || k.ArrowRight)
        + Number(this.driveHold.has("left")) - Number(this.driveHold.has("right")),
      -1,
      1,
    );
    motor.forward(this.driveFwd);
    const p = motor.position;
    const chunks = this.filters.buildings ? this.nearbyChunks(p.x, p.z, 90) : [];
    const reverse = motor.speed < -0.45;
    const wall = this.bumperNormal(p, this.driveFwd, chunks, reverse);

    motor.integrate(dt, {
      throttle,
      steer,
      brake: k.space || this.driveHold.has("brake"),
      boost: k.Shift || this.driveHold.has("boost"),
      onRoad: this.onCarriage(p.x, p.z),
      wall,
    });

    const ground = this.sampleGround(p.x, p.z);
    if (ground !== null) p.y += (ground - p.y) * (1 - Math.exp(-18 * dt));
    else p.y += (0.2 - p.y) * Math.min(1, 4 * dt);

    const chase = 1 - Math.exp(-(reverse ? 6.5 : 3.4) * dt);
    this.camLagFwd.lerp(this.driveFwd, chase);
    this.camLagFwd.y = 0;
    if (this.camLagFwd.lengthSq() < 1e-6) this.camLagFwd.copy(this.driveFwd);
    else this.camLagFwd.normalize();

    const wantFov = 58 + Math.min(8, Math.abs(motor.speed) * 0.22);
    this.camera.fov += (wantFov - this.camera.fov) * (1 - Math.exp(-3.2 * dt));
    this.camera.updateProjectionMatrix();

    this.controls.target.copy(p);
    this.followMotor(p, chunks, dt, false);
    if (this.speedo) this.speedo.textContent = `${motor.mph().toFixed(0)} mph`;
  }

  private updateSun() {
    const target = this.controls.target;
    const dist = this.camera.position.distanceTo(target);
    const above = (this.camera.position.y + 1200) / Math.max(0.25, this.sunDir.y);
    const skyDist = Math.max(2800, dist * 1.35, above);
    this.sunDisc.position.copy(target).addScaledVector(this.sunDir, skyDist);
    this.sunDisc.scale.setScalar(skyDist * 0.022);

    const shadowsOn = this.filters.buildings && dist < 2100;
    this.sun.castShadow = shadowsOn;
    if (!shadowsOn) {
      for (const chunk of this.buildingChunks) chunk.castShadow = false;
      return;
    }

    const extent = THREE.MathUtils.clamp(dist * 1.05, SHADOW_EXTENT_MIN, SHADOW_EXTENT_MAX);
    this.camMove.copy(target);
    if (this.driving) this.camMove.addScaledVector(this.driveFwd, extent * 0.45);
    this.sun.target.position.copy(this.camMove);
    this.sun.position.copy(this.camMove).addScaledVector(this.sunDir, extent * 3.4);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();

    const cam = this.sun.shadow.camera;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    cam.near = 4;
    cam.far = extent * 6.2;
    cam.updateProjectionMatrix();

    const reach = extent * 1.35;
    const focusX = this.camMove.x;
    const focusZ = this.camMove.z;
    for (const chunk of this.buildingChunks) {
      const sphere = chunk.geometry.boundingSphere;
      if (!sphere) {
        chunk.castShadow = false;
        continue;
      }
      this.chunkCenter.copy(sphere.center);
      chunk.localToWorld(this.chunkCenter);
      const dx = this.chunkCenter.x - focusX;
      const dz = this.chunkCenter.z - focusZ;
      chunk.castShadow = Math.hypot(dx, dz) < reach + sphere.radius;
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  private buildLabels(labels: MapLabel[]) {
    if (!this.labelLayer) return;
    this.labelLayer.replaceChildren();
    this.labelObjects = [];
    for (const label of labels) {
      const el = document.createElement("div");
      el.className = `map-label map-label--${label.kind}`;
      el.textContent = label.name;
      el.style.display = "none";
      this.labelLayer.appendChild(el);
      this.labelObjects.push({
        kind: label.kind,
        rank: labelRank(label.kind, label.name),
        local: new THREE.Vector3(label.x, label.y, label.z),
        el,
      });
    }
  }

  private labelKindOn(kind: MapLabel["kind"]) {
    if (this.hidingGround() && kind === "building") return false;
    if (kind === "road") return this.filters.roadLabels;
    if (kind === "building") return this.filters.buildingLabels;
    return this.filters.areaLabels;
  }

  private updateLabels() {
    if (!this.mapScene || !this.labelLayer) return;
    this.mapScene.updateWorldMatrix(true, false);
    this.camera.updateMatrixWorld();
    const rect = this.canvas.getBoundingClientRect();
    const layerRect = this.labelLayer.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    const ox = rect.left - layerRect.left;
    const oy = rect.top - layerRect.top;
    const viewDist = this.camera.position.distanceTo(this.controls.target);
    const far = viewDist > 4000;
    const mid = viewDist > 1500;
    const roadRankCap = far ? 0 : mid ? 1 : 2;
    const maxRoadTarget = far ? viewDist * 1.2 : mid ? Math.max(1100, viewDist * 0.8) : Math.max(420, viewDist * 2.6);
    const maxRoadCam = far ? viewDist * 2.2 : mid ? viewDist * 3.2 : viewDist * 4.8;
    const budget: Record<MapLabel["kind"], number> = {
      area: far ? 22 : mid ? 18 : 26,
      road: far ? 18 : mid ? 28 : 36,
      building: far ? 18 : mid ? 24 : 64,
    };
    const cell = far ? 150 : mid ? 118 : 86;

    type Candidate = {
      label: {
        kind: MapLabel["kind"];
        rank: number;
        local: THREE.Vector3;
        el: HTMLDivElement;
      };
      x: number;
      y: number;
      dist: number;
    };
    const byKind: Record<MapLabel["kind"], Candidate[]> = { area: [], road: [], building: [] };

    for (const label of this.labelObjects) {
      if (!this.labelKindOn(label.kind) || (label.kind === "road" && label.rank > roadRankCap)) {
        label.el.style.display = "none";
        continue;
      }
      this.labelScratch.copy(label.local).applyMatrix4(this.mapScene.matrixWorld);
      if (this.playMode === "plan" && this.lookReady) {
        const lx = this.labelScratch.x;
        const lz = this.labelScratch.z;
        if (
          lx < this.lookBounds.min.x ||
          lx > this.lookBounds.max.x ||
          lz < this.lookBounds.min.z ||
          lz > this.lookBounds.max.z
        ) {
          label.el.style.display = "none";
          continue;
        }
      }
      const dx = this.labelScratch.x - this.controls.target.x;
      const dz = this.labelScratch.z - this.controls.target.z;
      const dist = Math.hypot(dx, dz);
      if (label.kind === "road") {
        const camDist = this.labelScratch.distanceTo(this.camera.position);
        if (dist > maxRoadTarget || camDist > maxRoadCam) {
          label.el.style.display = "none";
          continue;
        }
      }
      this.labelScratch.project(this.camera);
      if (this.labelScratch.z < -1 || this.labelScratch.z > 1) {
        label.el.style.display = "none";
        continue;
      }
      const x = (this.labelScratch.x * 0.5 + 0.5) * w + ox;
      const y = (-this.labelScratch.y * 0.5 + 0.5) * h + oy;
      if (x < -60 || x > w + 60 || y < -30 || y > h + 30) {
        label.el.style.display = "none";
        continue;
      }
      byKind[label.kind].push({ label, x, y, dist });
    }

    for (const kind of ["area", "road", "building"] as const) {
      const list = byKind[kind];
      if (kind === "road") list.sort((a, b) => a.dist - b.dist || a.label.rank - b.label.rank);
      else list.sort((a, b) => a.label.rank - b.label.rank || a.dist - b.dist);
    }

    this.placedLabels.length = 0;
    const usedCells = new Set<string>();
    const usedRoadNames = new Set<string>();
    const shown: Record<MapLabel["kind"], number> = { area: 0, road: 0, building: 0 };
    const kinds = (["area", "road", "building"] as const).filter((k) => this.labelKindOn(k));
    const cursor = { area: 0, road: 0, building: 0 };

    const tryPlace = (kind: MapLabel["kind"]): boolean => {
      if (shown[kind] >= budget[kind]) return false;
      const list = byKind[kind];
      while (cursor[kind] < list.length) {
        const { label, x, y } = list[cursor[kind]++];
        const text = label.el.textContent ?? "";
        const nameKey = text.toLowerCase();
        if (kind === "road" && !far && usedRoadNames.has(nameKey)) {
          label.el.style.display = "none";
          continue;
        }
        const gx = Math.round(x / cell);
        const gy = Math.round(y / cell);
        const key = `${gx},${gy}`;
        if (usedCells.has(key)) {
          label.el.style.display = "none";
          continue;
        }
        const lw = Math.max(36, text.length * 6.4);
        const lh = kind === "area" ? 16 : 13;
        const box = { x: x - lw * 0.5, y: y - lh, w: lw, h: lh };
        if (boxesOverlap(box, this.placedLabels)) {
          label.el.style.display = "none";
          continue;
        }
        usedCells.add(key);
        if (kind === "road") usedRoadNames.add(nameKey);
        this.placedLabels.push(box);
        shown[kind]++;
        label.el.style.display = "block";
        label.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
        return true;
      }
      return false;
    };

    let added = true;
    while (added) {
      added = false;
      for (const kind of kinds) {
        if (tryPlace(kind)) added = true;
      }
    }

    for (const kind of kinds) {
      const list = byKind[kind];
      for (let i = cursor[kind]; i < list.length; i++) list[i].label.el.style.display = "none";
    }
  }
}

function labelRank(kind: MapLabel["kind"], name: string): number {
  if (/\bspinnaker\b/i.test(name)) return 0;
  if (kind === "area") return 0;
  if (kind === "building") return 3;
  const n = name.toLowerCase();
  if (
    /\b(eastern road|commercial road|london road|albert road|fratton road|highland road|milton road|copnor road|elm grove|northern parade)\b/.test(
      n,
    )
  ) {
    return 0;
  }
  if (/\b(road|street|parade|esplanade|avenue)\b/.test(n)) return 1;
  return 2;
}

function boxesOverlap(
  box: { x: number; y: number; w: number; h: number },
  placed: Array<{ x: number; y: number; w: number; h: number }>,
) {
  for (const p of placed) {
    if (box.x < p.x + p.w && box.x + box.w > p.x && box.y < p.y + p.h && box.y + box.h > p.y) {
      return true;
    }
  }
  return false;
}

function chunkBuildings(src: THREE.Mesh, cell: number): THREE.Group {
  const geom = src.geometry;
  const pos = geom.attributes.position.array as Float32Array;
  const nrm = geom.attributes.normal.array as Float32Array;
  const col = geom.attributes.color?.array as Float32Array | undefined;
  const colSize = geom.attributes.color?.itemSize ?? 3;
  const idx = geom.index?.array;
  if (!idx) return new THREE.Group();

  const bins = new Map<number, number[]>();
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i];
    const cx = Math.floor(pos[a * 3] / cell);
    const cz = Math.floor(pos[a * 3 + 2] / cell);
    const key = ((cx + 32768) << 16) | (cz + 32768);
    let bin = bins.get(key);
    if (!bin) {
      bin = [];
      bins.set(key, bin);
    }
    bin.push(a, idx[i + 1], idx[i + 2]);
  }

  const group = new THREE.Group();
  group.name = src.name;
  for (const indices of bins.values()) {
    const remap = new Map<number, number>();
    const newPos: number[] = [];
    const newNrm: number[] = [];
    const newCol: number[] = [];
    const newIdx = new Uint32Array(indices.length);
    let next = 0;
    for (let i = 0; i < indices.length; i++) {
      const old = indices[i];
      let ni = remap.get(old);
      if (ni === undefined) {
        ni = next++;
        remap.set(old, ni);
        const o = old * 3;
        newPos.push(pos[o], pos[o + 1], pos[o + 2]);
        newNrm.push(nrm[o], nrm[o + 1], nrm[o + 2]);
        if (col) {
          const c = old * colSize;
          newCol.push(col[c], col[c + 1], col[c + 2]);
        }
      }
      newIdx[i] = ni;
    }
    const chunkGeom = new THREE.BufferGeometry();
    chunkGeom.setAttribute("position", new THREE.Float32BufferAttribute(newPos, 3));
    chunkGeom.setAttribute("normal", new THREE.Float32BufferAttribute(newNrm, 3));
    if (newCol.length) chunkGeom.setAttribute("color", new THREE.Float32BufferAttribute(newCol, 3));
    chunkGeom.setIndex(new THREE.Uint32BufferAttribute(newIdx, 1));
    chunkGeom.computeBoundingSphere();
    const mesh = new THREE.Mesh(chunkGeom, src.material);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    group.add(mesh);
  }
  return group;
}

async function fetchRangedArrayBuffer(
  url: string,
  expected: number,
  onPct: (t: number) => void,
): Promise<ArrayBuffer> {
  const rangedUrl = `${url}${url.includes("?") ? "&" : "?"}chunks=1`;
  const out = new Uint8Array(expected);
  let offset = 0;
  while (offset < expected) {
    const end = Math.min(expected, offset + TERRAIN_RANGE_CHUNK) - 1;
    const res = await fetch(rangedUrl, {
      cache: "no-store",
      headers: { Range: `bytes=${offset}-${end}` },
    });
    if (!res.ok && res.status !== 206) throw new Error(`terrain bin ${res.status}`);
    const piece = new Uint8Array(await res.arrayBuffer());
    if (!piece.length) throw new Error("terrain bin range empty");
    if (res.status === 200) {
      if (piece.byteLength !== expected) {
        throw new Error(`terrain bin ${piece.byteLength} of ${expected}`);
      }
      onPct(1);
      return copyArrayBuffer(piece);
    }
    if (res.status !== 206) throw new Error(`terrain bin range ${res.status}`);
    if (offset === 0 && piece.byteLength === expected) {
      onPct(1);
      return copyArrayBuffer(piece);
    }
    if (offset + piece.length > expected) throw new Error("terrain bin range overflow");
    out.set(piece, offset);
    offset += piece.length;
    onPct(offset / expected);
  }
  if (offset !== expected) throw new Error(`terrain bin assembled ${offset} of ${expected}`);
  return copyArrayBuffer(out);
}

function copyArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const raw = bytes.buffer;
  if (raw instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === raw.byteLength) {
    return raw;
  }
  return bytes.slice().buffer;
}
