import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { TransformControls, TransformControlsGizmo } from 'three/examples/jsm/controls/TransformControls.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import {
  buildGroupFromSpec,
  evaluateCsgGeometries,
  geometryFor,
  makeGroupPivot,
  makeMirrorPivot,
  meshFromPart,
  mirrorLocalTransform,
  needsDoubleSide,
  partHandle,
  readGeometryUserData,
  writeGeometryUserData,
} from '../lib/buildMesh'
import {
  bindSkeleton,
  clampJointQuaternion,
  computeFootGroundDelta,
  inferRole,
  isHumanoidRole,
  jointLimitsOf,
  quatFromRestAxis,
  sceneHasHumanoid,
  type FootGroundAnchor,
  type FootGroundMode,
} from '../lib/skeleton'
import {
  applyBoneRig,
  assignedRoles,
  boneIdForPart,
  boneLength,
  clipBoneToMesh,
  linkBones as makeBoneLink,
  longestBoneInPart,
  placeBoneVisual,
  setBoneRole,
  unlinkBone,
  type BoneEditorInfo,
} from '../lib/bones'
import {
  DEFAULT_KNIFE_SIZE,
  makeKnifeGeometry,
  planeFromPoints,
  splitIslands,
  splitMeshByPlane,
  type CutLoopInfo,
  type KnifeShape,
  type KnifeSize,
} from '../lib/cutMesh'
import {
  makeArchAssembly,
  makeEyePair,
  makeHandlePart,
  makeRadialRing,
  makeWheelAssembly,
} from '../lib/recipes'
import type { ModelExt } from '../lib/fileSource'
import { sniffModel } from '../lib/fileSource'
import {
  applySpecUserData,
  MESHBENCH_KEY,
  packMeshbenchExtras,
  sanitizeExportUserData,
  specFromObject,
  unpackMeshbenchExtras,
  unwrapLoadedRoot,
  type SavedClip,
} from '../lib/meshbenchFile'
import type {
  CsgOpKind,
  HumanoidRole,
  JointLimits,
  MirrorAxis,
  ModelGroup,
  ModelPart,
  ModelSpec,
  PartAnchor,
  PartGeometryFields,
  PartShape,
  SceneNodeInfo,
  SkeletonBone,
  SkeletonLink,
} from '../lib/spec'
import { PART_SHAPE_LABELS, PART_SHAPES } from '../lib/spec'
import {
  clipDuration,
  lerpJoints,
  lerpPose,
  type AnimKey,
  type AnimPoseMesh,
  type ClipInfo,
  type JointPose,
} from '../lib/anim'
import { RagdollSim } from '../lib/ragdoll'

export type EditorTool = 'orbit' | 'translate' | 'rotate' | 'scale' | 'points' | 'inflate' | 'smooth' | 'cut'

type VertPick = {
  mesh: THREE.Mesh
  indices: number[]
  world: THREE.Vector3
}

const NODE_CLOUD_MAX = 900
const NODE_POOL_MAX = 5_000
const NODE_FRONT_RGB = [0.48, 0.843, 1] as const

type ViewportProps = {
  sourceKey: string
  sceneRev: number
  spec: ModelSpec | null
  glbUrl: string | null
  editing: boolean
  tool: EditorTool
  selectedPartId: string | null
  selectedPartIds: string[]
  brushRadius: number
  brushStrength: number
  onSelectPart: (id: string | null, opts?: { additive?: boolean }) => void
  onParts?: (parts: SceneNodeInfo[]) => void
  onCheckpoint?: () => void
  onHistoryChange?: (state: { undo: boolean; redo: boolean }) => void
  onClipChange?: (clip: ClipInfo) => void
  onCutLoopChange?: (loop: CutLoopInfo) => void
  onReady?: (api: ViewportApi) => void
  showTextures?: boolean
  ragdoll?: boolean
  ragdollSubParts?: boolean
  skeleton?: boolean
  onBonesChange?: (info: BoneEditorInfo) => void
}

export type RecipeKind = 'wheel' | 'arch' | 'handle' | 'eyes' | 'ring'

export type PartUpdatePatch = {
  color?: string
  roughness?: number
  metalness?: number
  shape?: PartShape
  mirror?: MirrorAxis | null
} & Partial<Omit<PartGeometryFields, 'mirror'>>

export type SkeletalPoseOptions = {
  groundFeet?: FootGroundMode
  antiSkate?: boolean
}

export type ViewportApi = {
  exportGlb: () => Promise<Blob>
  exportAs: (ext: ModelExt) => Promise<Blob>
  capturePng: () => string
  captureSpec: (base?: ModelSpec | null) => ModelSpec | null
  ground: () => void
  recenter: () => void
  groundAndCenterModel: () => void
  bakeMirror: (id: string) => { id: string; label: string } | null
  loadFile: (files: File | File[]) => Promise<{ spec?: ModelSpec; hasTextures: boolean }>
  setShowTextures: (on: boolean) => void
  setKnife: (opts: { shape: KnifeShape; size: KnifeSize; gizmo: 'translate' | 'rotate' | 'scale' }) => void
  cut: () => { pieces: { id: string; label: string }[]; split: boolean }
  clearCutLoop: () => CutLoopInfo
  undoCutNode: () => CutLoopInfo
  getCutLoop: () => CutLoopInfo
  setPartLabels: (labels: { id: string; label: string }[]) => void
  addShape: (shape: PartShape, color?: string) => { id: string; label: string }
  addRecipe: (kind: RecipeKind, color?: string) => { id: string; label: string }
  groupSelection: (ids: string[]) => { id: string; label: string } | null
  ungroup: (id: string) => boolean
  updatePart: (id: string, patch: PartUpdatePatch) => void
  csgParts: (aId: string, bId: string, op: CsgOpKind) => boolean
  pushHistory: () => void
  undo: () => boolean
  redo: () => boolean
  canUndo: () => boolean
  canRedo: () => boolean
  addAnimFrame: () => ClipInfo
  updateAnimFrame: () => ClipInfo
  deleteAnimFrame: (id: string) => ClipInfo
  selectAnimFrame: (id: string) => ClipInfo
  setAnimPlayhead: (time: number) => ClipInfo
  playAnim: () => ClipInfo
  pauseAnim: () => ClipInfo
  getClip: () => ClipInfo
  exportAnimatedGlb: () => Promise<Blob>
  hasSkeleton: () => boolean
  setShowSkeleton: (on: boolean) => void
  addBone: (partId: string) => BoneEditorInfo
  removeBone: (boneId: string) => BoneEditorInfo
  setBoneRole: (boneId: string, role: HumanoidRole | null) => BoneEditorInfo
  linkBones: (parentId: string, childId: string) => BoneEditorInfo
  unlinkBone: (childId: string) => BoneEditorInfo
  selectBone: (boneId: string | null) => BoneEditorInfo
  getBones: () => BoneEditorInfo
  applySkeletalPose: (joints: JointPose[], opts?: SkeletalPoseOptions) => JointPose[]
  resetFootAnchor: () => void
  captureSkeletalPose: () => JointPose[]
  captureLivePose: () => JointPose[]
  applyRestPose: () => void
  appendSkeletalFrame: (joints: JointPose[], time?: number) => ClipInfo
  replaceSkeletalClip: (frames: { time: number; joints: JointPose[] }[]) => ClipInfo
  skeletonRest: () => { joints: JointPose[]; spec: ModelSpec | null }
  snapshotRest: () => void
  adoptSpec: (spec: ModelSpec) => void
  setRagdoll: (on: boolean, includeSubParts: boolean) => void
  setJointLimits: (id: string, limits: JointLimits) => void
  previewJointLimit: (id: string, axis: 'x' | 'y' | 'z', degrees: number) => void
  endJointLimitPreview: () => void
  setFollowLive: (on: boolean) => void
}

export function Viewport({
  sourceKey: _sourceKey,
  sceneRev,
  spec,
  glbUrl,
  editing,
  tool,
  selectedPartId,
  selectedPartIds,
  brushRadius,
  brushStrength,
  onSelectPart,
  onParts,
  onCheckpoint,
  onHistoryChange,
  onClipChange,
  onCutLoopChange,
  onReady,
  showTextures = false,
  ragdoll = false,
  ragdollSubParts = true,
  skeleton = false,
  onBonesChange,
}: ViewportProps) {
  const mountRef = useRef<HTMLDivElement>(null)
  const apiRef = useRef<ViewportHandle | null>(null)

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    const handle = new ViewportHandle(mount, onSelectPart, onParts)
    handle.setHistoryHooks(onCheckpoint, onHistoryChange)
    handle.setClipHook(onClipChange)
    handle.setCutLoopHook(onCutLoopChange)
    handle.setBonesHook(onBonesChange)
    apiRef.current = handle
    onReady?.({
      exportGlb: () => handle.exportGlb(),
      exportAs: (ext) => handle.exportAs(ext),
      capturePng: () => handle.capturePng(),
      captureSpec: (base) => handle.captureSpec(base),
      ground: () => handle.ground(),
      recenter: () => handle.recenter(),
      groundAndCenterModel: () => handle.groundAndCenterModel(),
      bakeMirror: (id) => handle.bakeMirror(id),
      loadFile: (files) => handle.loadFile(files),
      setShowTextures: (on) => handle.setShowTextures(on),
      setKnife: (opts) => handle.setKnife(opts),
      cut: () => handle.cut(),
      clearCutLoop: () => handle.clearCutLoop(),
      undoCutNode: () => handle.undoCutNode(),
      getCutLoop: () => handle.getCutLoop(),
      setPartLabels: (labels) => handle.setPartLabels(labels),
      addShape: (shape, color) => handle.addShape(shape, color),
      addRecipe: (kind, color) => handle.addRecipe(kind, color),
      groupSelection: (ids) => handle.groupSelection(ids),
      ungroup: (id) => handle.ungroup(id),
      updatePart: (id, patch) => handle.updatePart(id, patch),
      csgParts: (aId, bId, op) => handle.csgParts(aId, bId, op),
      pushHistory: () => handle.pushHistory(),
      undo: () => handle.undo(),
      redo: () => handle.redo(),
      canUndo: () => handle.canUndo(),
      canRedo: () => handle.canRedo(),
      addAnimFrame: () => handle.addAnimFrame(),
      updateAnimFrame: () => handle.updateAnimFrame(),
      deleteAnimFrame: (id) => handle.deleteAnimFrame(id),
      selectAnimFrame: (id) => handle.selectAnimFrame(id),
      setAnimPlayhead: (time) => handle.setAnimPlayhead(time),
      playAnim: () => handle.playAnim(),
      pauseAnim: () => handle.pauseAnim(),
      getClip: () => handle.getClip(),
      exportAnimatedGlb: () => handle.exportAnimatedGlb(),
      hasSkeleton: () => handle.hasSkeleton(),
      setShowSkeleton: (on) => handle.setShowSkeleton(on),
      addBone: (partId) => handle.addBone(partId),
      removeBone: (boneId) => handle.removeBone(boneId),
      setBoneRole: (boneId, role) => handle.setBoneRole(boneId, role),
      linkBones: (parentId, childId) => handle.linkBones(parentId, childId),
      unlinkBone: (childId) => handle.unlinkBone(childId),
      selectBone: (boneId) => handle.selectBone(boneId),
      getBones: () => handle.getBones(),
      applySkeletalPose: (joints, opts) => handle.applySkeletalPose(joints, undefined, opts),
      resetFootAnchor: () => handle.resetFootAnchor(),
      captureSkeletalPose: () => handle.captureSkeletalPose(),
      captureLivePose: () => handle.captureLivePose(),
      applyRestPose: () => handle.applyRestPose(),
      appendSkeletalFrame: (joints, time) => handle.appendSkeletalFrame(joints, time),
      replaceSkeletalClip: (frames) => handle.replaceSkeletalClip(frames),
      skeletonRest: () => handle.skeletonRest(),
      snapshotRest: () => handle.snapshotRest(),
      adoptSpec: (next) => handle.adoptSpec(next),
      setRagdoll: (on, includeSubParts) => handle.setRagdoll(on, includeSubParts),
      setJointLimits: (id, limits) => handle.setJointLimits(id, limits),
      previewJointLimit: (id, axis, degrees) => handle.previewJointLimit(id, axis, degrees),
      endJointLimitPreview: () => handle.endJointLimitPreview(),
      setFollowLive: (on) => handle.setFollowLive(on),
    })
    return () => {
      handle.dispose()
      apiRef.current = null
    }
  }, [onSelectPart, onParts, onReady])

  useEffect(() => {
    apiRef.current?.setHistoryHooks(onCheckpoint, onHistoryChange)
  }, [onCheckpoint, onHistoryChange])

  useEffect(() => {
    apiRef.current?.setClipHook(onClipChange)
  }, [onClipChange])

  useEffect(() => {
    apiRef.current?.setCutLoopHook(onCutLoopChange)
  }, [onCutLoopChange])

  useEffect(() => {
    apiRef.current?.setCutLoopHook(onCutLoopChange)
  }, [onCutLoopChange])

  useEffect(() => {
    if (!spec && !glbUrl) return
    void apiRef.current?.show({ spec, glbUrl })
  }, [sceneRev])

  useEffect(() => {
    apiRef.current?.setEditing(tool)
  }, [editing, tool])

  useEffect(() => {
    apiRef.current?.setBrush(brushRadius, brushStrength)
  }, [brushRadius, brushStrength])

  useEffect(() => {
    apiRef.current?.highlight(selectedPartId, selectedPartIds)
  }, [selectedPartId, selectedPartIds])

  useEffect(() => {
    apiRef.current?.setShowTextures(showTextures)
  }, [showTextures])

  useEffect(() => {
    apiRef.current?.setRagdoll(ragdoll, ragdollSubParts)
  }, [ragdoll, ragdollSubParts, selectedPartId])

  useEffect(() => {
    apiRef.current?.setBonesHook(onBonesChange)
  }, [onBonesChange])

  useEffect(() => {
    apiRef.current?.setShowSkeleton(skeleton)
  }, [skeleton])

  return <div className="viewport-canvas" ref={mountRef} />
}

class ViewportHandle {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private orbit: OrbitControls
  private transform: TransformControls
  private modelRoot = new THREE.Group()
  private grid: THREE.GridHelper
  private brushCursor: THREE.Mesh
  private raycaster = new THREE.Raycaster()
  private pointer = new THREE.Vector2()
  private frame = 0
  private disposed = false
  private sculpting = false
  private tool: EditorTool = 'orbit'
  private brushRadius = 0.32
  private brushStrength = 0.7
  private world = new THREE.Vector3()
  private local = new THREE.Vector3()
  private tmp = new THREE.Vector3()
  private nrm = new THREE.Vector3()
  private inv = new THREE.Matrix4()
  private sculptTarget: THREE.Mesh | null = null
  private selectedId: string | null = null
  private nodeHover: VertPick | null = null
  private nodeSel: VertPick | null = null
  private nodeAnchor = new THREE.Object3D()
  private moveAnchor = new THREE.Object3D()
  private nodeMarker: THREE.Mesh
  private nodeCloud: THREE.Points
  private nodeShadeMesh: THREE.Mesh[] = []
  private nodeShadeIndex: number[] = []
  private nodePool: {
    wx: number
    wy: number
    wz: number
    nrms: number[]
    mesh: THREE.Mesh
    index: number
  }[] = []
  private knife: THREE.Mesh
  private knifeShape: KnifeShape = 'plane'
  private knifeSize: KnifeSize = { ...DEFAULT_KNIFE_SIZE }
  private knifeSeq = 0
  private cutLoop: { world: THREE.Vector3; mesh: THREE.Mesh }[] = []
  private cutClosed = false
  private cutPath: THREE.Line
  private cutDots: THREE.Points
  private cutPlane: THREE.Mesh
  private onCutLoopChange?: (loop: CutLoopInfo) => void
  private mount: HTMLElement
  private onSelectPart: (id: string | null, opts?: { additive?: boolean }) => void
  private onParts?: (parts: SceneNodeInfo[]) => void
  private selectedIds: string[] = []
  private onCheckpoint?: () => void
  private onHistoryChange?: (state: { undo: boolean; redo: boolean }) => void
  private onClipChange?: (clip: ClipInfo) => void
  private past: THREE.Group[] = []
  private future: THREE.Group[] = []
  private showTextures = false
  private hasFileTextures = false
  private importUrls: string[] = []
  private animKeys: AnimKey[] = []
  private animPlayhead = 0
  private animPlaying = false
  private animSelected: string | null = null
  private animSeq = 0
  private lastTickMs = 0
  private nodeCamKey = ''
  private lastSpec: ModelSpec | null = null
  private mocapRecording = false
  private restJoints: JointPose[] = []
  private plantedFootAnchor: FootGroundAnchor | null = null
  private limitPreview: { id: string; quat: THREE.Quaternion } | null = null
  private followLive = false
  private followDragging = false
  private followHasOffset = false
  private followLocalOffset = new THREE.Vector3()
  private followFacing = new THREE.Quaternion()
  private followCenter = new THREE.Vector3()
  private followYaw = new THREE.Euler()
  private followInv = new THREE.Quaternion()
  private followDesired = new THREE.Vector3()
  private followDelta = new THREE.Vector3()
  private ragdoll: RagdollSim
  private ragdollOn = false
  private ragdollSubParts = true
  private skeletonEdit = false
  private selectedBoneId: string | null = null
  private boneRoot = new THREE.Group()
  private boneAnchor = new THREE.Object3D()
  private boneQuat = new THREE.Quaternion()
  private boneDragLength = 0.1
  private boneShaftGeo = new THREE.CylinderGeometry(1, 1, 1, 10)
  private boneJointGeo = new THREE.SphereGeometry(1, 12, 10)
  private boneVisuals = new Map<
    string,
    { group: THREE.Group; shaft: THREE.Mesh; head: THREE.Mesh; tail: THREE.Mesh }
  >()
  private linkVisuals = new Map<string, THREE.Mesh>()
  private onBonesChange?: (info: BoneEditorInfo) => void
  private boneTmpA = new THREE.Vector3()
  private boneTmpB = new THREE.Vector3()
  private focusKey = ''
  private focusGoal: { target: THREE.Vector3; position: THREE.Vector3 } | null = null
  private emptyPointer: { x: number; y: number } | null = null

  constructor(
    mount: HTMLElement,
    onSelectPart: (id: string | null, opts?: { additive?: boolean }) => void,
    onParts?: (parts: SceneNodeInfo[]) => void,
  ) {
    this.mount = mount
    this.onSelectPart = onSelectPart
    this.onParts = onParts
    this.ragdoll = new RagdollSim(this.modelRoot, (id) => this.findHandle(id))
    const w = mount.clientWidth || 640
    const h = mount.clientHeight || 480
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setSize(w, h)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.shadowMap.enabled = true
    mount.appendChild(this.renderer.domElement)

    this.camera = new THREE.PerspectiveCamera(40, w / Math.max(h, 1), 0.05, 400)
    this.camera.position.set(2.4, 1.8, 3.4)

    this.scene.background = new THREE.Color(0x1c140f)
    this.scene.add(new THREE.HemisphereLight(0xffe6c9, 0x3a2a22, 1.05))
    const key = new THREE.DirectionalLight(0xfff4e6, 1.15)
    key.position.set(3, 6, 4)
    key.castShadow = true
    this.scene.add(key)
    this.scene.add(new THREE.DirectionalLight(0x7ad7ff, 0.35).translateX(-4).translateY(2).translateZ(-2))

    this.grid = new THREE.GridHelper(8, 16, 0x6a5344, 0x3a2c24)
    this.scene.add(this.grid)
    this.scene.add(this.modelRoot)
    this.boneRoot.name = 'skeleton-bones'
    this.boneRoot.visible = false
    this.boneRoot.userData.skeletonOverlay = true
    this.scene.add(this.boneRoot)
    this.boneAnchor.name = 'bone-anchor'
    this.scene.add(this.boneAnchor)

    this.brushCursor = new THREE.Mesh(
      new THREE.SphereGeometry(1, 28, 16),
      new THREE.MeshBasicMaterial({
        color: 0x7ad7ff,
        wireframe: true,
        transparent: true,
        opacity: 0.7,
        depthTest: false,
      }),
    )
    this.brushCursor.visible = false
    this.brushCursor.renderOrder = 10
    this.scene.add(this.brushCursor)

    this.nodeMarker = new THREE.Mesh(
      new THREE.SphereGeometry(1, 16, 12),
      new THREE.MeshBasicMaterial({
        color: 0x7ad7ff,
        depthTest: false,
        transparent: true,
        opacity: 0.95,
      }),
    )
    this.nodeMarker.visible = false
    this.nodeMarker.renderOrder = 12
    this.scene.add(this.nodeMarker)

    this.nodeCloud = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({
        color: 0xffffff,
        vertexColors: true,
        size: 8,
        sizeAttenuation: false,
        depthTest: true,
        transparent: true,
        opacity: 0.95,
      }),
    )
    this.nodeCloud.visible = false
    this.nodeCloud.frustumCulled = false
    this.nodeCloud.renderOrder = 11
    this.scene.add(this.nodeCloud)

    this.knife = new THREE.Mesh(
      makeKnifeGeometry('plane', this.knifeSize),
      new THREE.MeshStandardMaterial({
        color: 0xffc44d,
        emissive: 0x5a3a10,
        emissiveIntensity: 0.35,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        side: THREE.DoubleSide,
        roughness: 0.4,
        metalness: 0.05,
      }),
    )
    this.knife.position.set(0, 0.95, 0)
    this.knife.visible = false
    this.knife.renderOrder = 6
    this.knife.userData.knife = true
    this.refreshKnifeEdges()
    this.scene.add(this.knife)

    this.cutPath = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({
        color: 0xffb454,
        depthTest: true,
        transparent: true,
        opacity: 0.98,
      }),
    )
    this.cutPath.frustumCulled = false
    this.cutPath.renderOrder = 12
    this.cutPath.visible = false
    this.scene.add(this.cutPath)
    this.cutDots = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({
        color: 0xffe066,
        size: 11,
        sizeAttenuation: false,
        depthTest: false,
        transparent: true,
        opacity: 1,
      }),
    )
    this.cutDots.frustumCulled = false
    this.cutDots.renderOrder = 13
    this.cutDots.visible = false
    this.scene.add(this.cutDots)
    this.cutPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        color: 0xffc14a,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    )
    this.cutPlane.frustumCulled = false
    this.cutPlane.renderOrder = 11
    this.cutPlane.visible = false
    this.cutPlane.raycast = () => undefined
    this.scene.add(this.cutPlane)

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement)
    this.orbit.enableDamping = true
    this.orbit.target.set(0, 0.7, 0)
    this.orbit.addEventListener('start', () => {
      this.followDragging = true
      this.focusGoal = null
    })
    this.orbit.addEventListener('end', () => {
      this.followDragging = false
      if (this.followLive) this.captureFollowOffset()
    })

    this.transform = new TransformControls(this.camera, this.renderer.domElement)
    this.transform.setSpace('world')
    this.transform.setSize(1.65)
    this.transform.showX = true
    this.transform.showY = true
    this.transform.showZ = true
    this.thickenRotateGizmo()
    this.transform.addEventListener('dragging-changed', (event) => {
      this.orbit.enabled = !event.value
      if (event.value) {
        this.checkpoint()
        return
      }
      if (this.tool === 'points' && this.nodeSel) {
        this.nodeSel.mesh.geometry.computeVertexNormals()
        this.refreshNodeOverlay()
      }
      if (this.transform.object === this.moveAnchor) {
        const handle = this.findHandle(this.selectedId)
        if (handle) this.placeMoveAnchor(handle)
      }
      if (event.value && this.transform.object === this.boneAnchor) {
        this.boneDragLength = this.selectedBoneWorldLength()
      }
      if (!event.value && this.transform.object === this.boneAnchor) {
        this.placeBoneAnchor()
        this.emitBones()
      }
    })
    this.transform.addEventListener('objectChange', () => {
      this.onGizmoChange()
    })
    this.nodeAnchor.name = 'node-anchor'
    this.moveAnchor.name = 'move-anchor'
    this.scene.add(this.nodeAnchor)
    this.scene.add(this.moveAnchor)
    this.scene.add(this.transform.getHelper())

    const canvas = this.renderer.domElement
    canvas.style.touchAction = 'none'
    canvas.addEventListener('pointerdown', this.onPointerDown, true)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('lostpointercapture', this.onPointerUp)
    canvas.addEventListener('contextmenu', this.onContextMenu)
    window.addEventListener('resize', this.onResize)

    const tick = () => {
      if (this.disposed) return
      this.frame = requestAnimationFrame(tick)
      const now = performance.now()
      const dt = this.lastTickMs ? Math.min(0.08, (now - this.lastTickMs) / 1000) : 0
      this.lastTickMs = now
      this.orbit.update()
      this.tickFocus(dt)
      if (this.ragdollOn && this.ragdoll.active) this.ragdoll.tick(dt)
      else if (this.followLive) this.followLiveCharacter()
      if (this.animPlaying && !this.ragdollOn) this.tickAnim(dt)
      if (this.tool === 'points' || this.tool === 'cut') this.updateNodeOverlayView()
      this.updateNodeMarkerScale()
      if (this.skeletonEdit) this.syncBoneOverlay()
      this.renderer.render(this.scene, this.camera)
    }
    tick()
  }

  public setHistoryHooks(
    onCheckpoint?: () => void,
    onHistoryChange?: (state: { undo: boolean; redo: boolean }) => void,
  ): void {
    this.onCheckpoint = onCheckpoint
    this.onHistoryChange = onHistoryChange
  }

  public setClipHook(onClipChange?: (clip: ClipInfo) => void): void {
    this.onClipChange = onClipChange
    this.emitClip()
  }

  public setBonesHook(onBonesChange?: (info: BoneEditorInfo) => void): void {
    this.onBonesChange = onBonesChange
  }

  public setCutLoopHook(onCutLoopChange?: (loop: CutLoopInfo) => void): void {
    this.onCutLoopChange = onCutLoopChange
    this.emitCutLoop()
  }

  public canUndo(): boolean {
    return this.past.length > 0
  }

  public canRedo(): boolean {
    return this.future.length > 0
  }

  public pushHistory(): void {
    this.future = []
    this.past.push(deepCloneGroup(this.modelRoot))
    if (this.past.length > 16) {
      const dropped = this.past.shift()
      disposeGroup(dropped)
    }
    this.emitHistory()
  }

  public undo(): boolean {
    if (!this.past.length) return false
    this.future.push(deepCloneGroup(this.modelRoot))
    if (this.future.length > 16) {
      const dropped = this.future.shift()
      disposeGroup(dropped)
    }
    const prev = this.past.pop()
    if (!prev) return false
    this.applyGroup(prev)
    disposeGroup(prev)
    this.emitHistory()
    return true
  }

  public redo(): boolean {
    if (!this.future.length) return false
    this.past.push(deepCloneGroup(this.modelRoot))
    if (this.past.length > 16) {
      const dropped = this.past.shift()
      disposeGroup(dropped)
    }
    const next = this.future.pop()
    if (!next) return false
    this.applyGroup(next)
    disposeGroup(next)
    this.emitHistory()
    return true
  }

  private checkpoint(): void {
    this.pushHistory()
    this.onCheckpoint?.()
  }

  private emitHistory(): void {
    this.onHistoryChange?.({ undo: this.canUndo(), redo: this.canRedo() })
  }

  private applyGroup(group: THREE.Group): void {
    this.transform.detach()
    this.clearModel()
    this.modelRoot.scale.copy(group.scale)
    this.modelRoot.position.copy(group.position)
    this.modelRoot.rotation.copy(group.rotation)
    const live = deepCloneGroup(group)
    for (const child of [...live.children]) this.modelRoot.add(child)
    this.hasFileTextures = false
    this.modelRoot.traverse((child) => {
      if (child instanceof THREE.Mesh && materialsHaveTexture(child.userData.fileMat ?? child.material)) {
        this.hasFileTextures = true
      }
    })
    this.tagParts()
    this.onParts?.(this.listParts())
    this.applyTextureMode()
    this.nodeSel = null
    this.nodeHover = null
    this.attachGizmo()
    this.highlight(this.selectedId)
    if (this.tool === 'points' || this.tool === 'cut') this.refreshNodeOverlay()
    if (this.ragdollOn) this.syncRagdoll()
    if (this.skeletonEdit) this.rebuildBoneOverlay()
  }

  public async show(args: { spec: ModelSpec | null; glbUrl: string | null }): Promise<void> {
    if (args.glbUrl) {
      const gltf = await new GLTFLoader().loadAsync(args.glbUrl)
      this.clearModel()
      this.restJoints = []
      this.lastSpec = args.spec
      this.fitIn(gltf.scene)
    } else if (args.spec) {
      this.clearModel()
      this.restJoints = []
      this.lastSpec = bindSkeleton(args.spec)
      this.fitIn(buildGroupFromSpec(this.lastSpec))
    }
    if (this.ragdollOn) this.syncRagdoll()
    if (this.skeletonEdit) this.rebuildBoneOverlay()
  }

  public setShowTextures(on: boolean): void {
    this.showTextures = on
    this.applyTextureMode()
  }

  public setRagdoll(on: boolean, includeSubParts: boolean): void {
    const wasOn = this.ragdollOn
    this.ragdollOn = on
    this.ragdollSubParts = includeSubParts
    if (on && !wasOn) {
      this.checkpoint()
      this.animPlaying = false
      this.emitClip()
      this.orbit.enabled = true
    }
    this.syncRagdoll()
    if (!on && wasOn) this.attachGizmo()
  }

  public setShowSkeleton(on: boolean): void {
    this.skeletonEdit = on
    this.boneRoot.visible = on
    if (on) {
      if (this.selectedId) {
        const bone = this.bones().find((entry) => entry.partId === this.selectedId)
        if (bone) this.selectedBoneId = bone.id
      }
      this.rebuildBoneOverlay()
      this.attachGizmo()
    } else {
      this.selectedBoneId = null
      if (this.transform.object === this.boneAnchor) this.transform.detach()
    }
    this.emitBones()
  }

  public addBone(partId: string): BoneEditorInfo {
    if (!partId) return this.boneInfo()
    const existing = this.bones().find((bone) => bone.partId === partId)
    if (existing) {
      this.selectedBoneId = existing.id
      this.selectedId = partId
      this.rebuildBoneOverlay()
      this.attachGizmo()
      this.emitBones()
      return this.boneInfo()
    }
    const mesh = this.findPart(partId)
    const handle = this.findHandle(partId)
    if (!mesh || !handle) return this.boneInfo()
    const placed = longestBoneInPart(mesh, handle)
    if (!placed) return this.boneInfo()
    this.checkpoint()
    const part = this.lastSpec?.parts.find((entry) => entry.id === partId)
    const role = part ? inferRole(part) : undefined
    const taken = assignedRoles(this.bones())
    const bone: SkeletonBone = {
      id: boneIdForPart(partId),
      partId,
      head: placed.head,
      tail: placed.tail,
      ...(role && !taken[role] ? { role } : {}),
    }
    this.commitBoneState([...this.bones(), bone], this.links(), bone.id)
    this.onSelectPart(partId)
    this.selectedId = partId
    return this.boneInfo()
  }

  public removeBone(boneId: string): BoneEditorInfo {
    if (!this.bones().some((bone) => bone.id === boneId)) return this.boneInfo()
    this.checkpoint()
    const bones = this.bones().filter((bone) => bone.id !== boneId)
    const links = this.links().filter((link) => link.parent !== boneId && link.child !== boneId)
    const nextSelected = this.selectedBoneId === boneId ? null : this.selectedBoneId
    this.commitBoneState(bones, links, nextSelected)
    return this.boneInfo()
  }

  public setBoneRole(boneId: string, role: HumanoidRole | null): BoneEditorInfo {
    if (!this.boneById(boneId)) return this.boneInfo()
    this.checkpoint()
    this.commitBoneState(setBoneRole(this.bones(), boneId, role), this.links(), boneId)
    return this.boneInfo()
  }

  public linkBones(parentId: string, childId: string): BoneEditorInfo {
    const next = makeBoneLink(this.links(), parentId, childId)
    if (!next) return this.boneInfo()
    this.checkpoint()
    this.commitBoneState(this.bones(), next, this.selectedBoneId)
    return this.boneInfo()
  }

  public unlinkBone(childId: string): BoneEditorInfo {
    this.checkpoint()
    this.commitBoneState(this.bones(), unlinkBone(this.links(), childId), this.selectedBoneId)
    return this.boneInfo()
  }

  public selectBone(boneId: string | null): BoneEditorInfo {
    this.selectedBoneId = boneId
    const bone = boneId ? this.boneById(boneId) : null
    if (bone) {
      this.selectedId = bone.partId
      this.onSelectPart(bone.partId)
    }
    this.rebuildBoneOverlay()
    this.attachGizmo()
    this.emitBones()
    this.focusSelection()
    return this.boneInfo()
  }

  public getBones(): BoneEditorInfo {
    return this.boneInfo()
  }

  private syncRagdoll(): void {
    if (!this.ragdollOn) {
      this.ragdoll.stop()
      return
    }
    const config = {
      includeSubParts: this.ragdollSubParts,
      selectedId: this.selectedId,
      skeleton: this.lastSpec?.skeleton ?? null,
    }
    if (this.ragdoll.matches(config)) return
    this.ragdoll.start(config)
    this.transform.detach()
    this.transform.enabled = false
  }

  public setKnife(opts: { shape: KnifeShape; size: KnifeSize; gizmo: 'translate' | 'rotate' | 'scale' }): void {
    const sameShape = opts.shape === this.knifeShape
    const sameSize =
      this.knifeSize.width === opts.size.width &&
      this.knifeSize.height === opts.size.height &&
      this.knifeSize.depth === opts.size.depth &&
      this.knifeSize.radius === opts.size.radius &&
      this.knifeSize.thickness === opts.size.thickness
    this.knifeShape = opts.shape
    this.knifeSize = { ...opts.size }
    if (!sameShape || !sameSize) {
      this.knife.geometry.dispose()
      this.knife.geometry = makeKnifeGeometry(this.knifeShape, this.knifeSize)
      this.knife.scale.set(1, 1, 1)
      this.refreshKnifeEdges()
    }
    if (this.tool === 'cut') this.attachGizmo()
  }

  public setPartLabels(labels: { id: string; label: string }[]): void {
    const byId = new Map(labels.map((item) => [item.id, item.label.trim()]))
    this.modelRoot.traverse((child) => {
      if (!child.userData.partId) return
      const label = byId.get(String(child.userData.partId))
      if (!label) return
      child.name = label
      child.userData.partId = labelToId(label, String(child.userData.partId))
      child.userData.needsLabel = false
    })
    this.tagParts()
    this.onParts?.(this.listParts())
  }

  public addShape(shape: PartShape, color = '#c47a4a'): { id: string; label: string } {
    this.checkpoint()
    const used = new Set<string>()
    this.modelRoot.traverse((child) => {
      if (child.userData.partId) used.add(String(child.userData.partId))
    })
    const base = PART_SHAPE_LABELS[shape]
    let n = 1
    let id: string = shape
    while (used.has(id)) {
      n += 1
      id = `${shape}-${n}`
    }
    const label = n === 1 ? base : `${base} ${n}`
    const pos: [number, number, number] = [0, 0.55, 0]
    const selected = this.findHandle(this.selectedId)
    const host =
      selected?.userData.isGroup
        ? selected
        : selected?.parent?.userData.isGroup
          ? selected.parent
          : this.modelRoot
    if (selected?.userData.isGroup) {
      pos[0] = 0.35
      pos[1] = 0
      pos[2] = 0
    } else if (selected && !selected.userData.isGroup) {
      const handle = selected
      pos[0] = handle.position.x + Math.max(0.55, handle.scale.x * 0.7)
      pos[1] = handle.position.y
      pos[2] = handle.position.z
    } else if (this.modelRoot.children.length) {
      const box = new THREE.Box3().setFromObject(this.modelRoot)
      if (!box.isEmpty() && isFiniteBox(box)) {
        this.modelRoot.updateMatrixWorld(true)
        this.inv.copy(this.modelRoot.matrixWorld).invert()
        this.world.set(0, box.max.y + 0.15, 0)
        this.local.copy(this.world).applyMatrix4(this.inv)
        pos[0] = this.local.x
        pos[1] = this.local.y
        pos[2] = this.local.z
      }
    }
    const mesh = meshFromPart(
      {
        id,
        label,
        shape,
        position: pos,
        rotation: [0, 0, 0],
        scale: [0.42, 0.42, 0.42],
        color,
        roughness: 0.72,
        metalness: 0.05,
      },
      'medium',
    )
    const wrap = new THREE.Group()
    wrap.name = label
    wrap.userData.partId = id
    wrap.userData.partPivot = true
    wrap.position.copy(mesh.position)
    mesh.position.set(0, 0, 0)
    wrap.add(mesh)
    host.add(wrap)
    this.tagParts()
    this.onParts?.(this.listParts())
    this.selectedId = id
    this.onSelectPart(id)
    this.attachGizmo()
    return { id, label }
  }

  public addRecipe(kind: RecipeKind, color = '#c47a4a'): { id: string; label: string } {
    this.checkpoint()
    const used = new Set<string>()
    this.modelRoot.traverse((child) => {
      if (child.userData.partId) used.add(String(child.userData.partId))
    })
    const density = this.lastSpec?.density ?? 'medium'
    const selected = this.findHandle(this.selectedId)
    const selectedMesh = this.selectedId ? this.findPrimaryMesh(this.selectedId) : null
    const host =
      selected?.userData.isGroup
        ? selected
        : selected?.parent?.userData.isGroup
          ? selected.parent
          : this.modelRoot

    const wrapPart = (part: ModelPart): THREE.Group => {
      const mesh = meshFromPart(part, density)
      const wrap = new THREE.Group()
      wrap.name = part.label || part.id
      wrap.userData.partId = part.id
      wrap.userData.partPivot = true
      wrap.position.copy(mesh.position)
      wrap.rotation.copy(mesh.rotation)
      mesh.position.set(0, 0, 0)
      mesh.rotation.set(0, 0, 0)
      wrap.add(mesh)
      return wrap
    }

    let focusId = ''
    let focusLabel = ''

    if (kind === 'wheel') {
      const { group, parts } = makeWheelAssembly(used, { position: [0, 0.25, 0] })
      const groupPivot = makeGroupPivot(group)
      for (const p of parts) groupPivot.add(wrapPart(p))
      host.add(groupPivot)
      focusId = group.id
      focusLabel = group.label
    } else if (kind === 'arch') {
      const { part } = makeArchAssembly(used, { color })
      this.modelRoot.add(wrapPart(part))
      focusId = part.id
      focusLabel = part.label
    } else if (kind === 'handle') {
      const part = makeHandlePart(used, { color })
      host.add(wrapPart(part))
      focusId = part.id
      focusLabel = part.label
    } else if (kind === 'eyes') {
      const targetPivot = selectedMesh ? partHandle(selectedMesh) : this.findHandle('head')
      const targetMesh = targetPivot && !targetPivot.userData.isGroup
        ? this.findPrimaryMesh(String(targetPivot.userData.partId))
        : selectedMesh
      let spread = 0.14
      let y = 0.08
      let z = 0.24
      let size = 0.055
      if (targetMesh) {
        const sx = Math.abs(targetMesh.scale.x)
        const sy = Math.abs(targetMesh.scale.y)
        const sz = Math.abs(targetMesh.scale.z)
        spread = Math.max(0.03, sx * 0.28)
        y = sy * 0.12
        z = sz * 0.46
        size = Math.max(0.025, Math.min(sx, sy) * 0.14)
      }
      const eyes = makeEyePair(used, { spread, y, z, size })
      const parentObj = targetPivot ?? this.modelRoot
      for (const eye of eyes) parentObj.add(wrapPart(eye))
      focusId = eyes[0].id
      focusLabel = 'Eyes'
    } else {
      const template: Partial<ModelPart> | undefined = selectedMesh
        ? {
            id: selectedMesh.userData.partId ? String(selectedMesh.userData.partId) : 'spoke',
            label: selectedMesh.name || 'Spoke',
            shape: PART_SHAPES.includes(selectedMesh.userData.shape as PartShape)
              ? (selectedMesh.userData.shape as PartShape)
              : 'box',
            scale: [
              Math.max(0.05, selectedMesh.scale.x * 0.55),
              Math.max(0.05, selectedMesh.scale.y * 0.55),
              Math.max(0.05, selectedMesh.scale.z * 0.55),
            ],
            color,
          }
        : undefined
      const ringParts = makeRadialRing(used, {
        count: 6,
        radius: 0.42,
        center: [0, 0.3, 0],
        template,
      })
      for (const p of ringParts) host.add(wrapPart(p))
      focusId = ringParts[0].id
      focusLabel = 'Radial ring'
    }

    this.tagParts()
    this.onParts?.(this.listParts())
    this.selectedId = focusId
    this.onSelectPart(focusId)
    this.attachGizmo()
    return { id: focusId, label: focusLabel }
  }

  public cut(): { pieces: { id: string; label: string }[]; split: boolean } {
    if (!this.modelRoot.children.length) return { pieces: [], split: false }
    if (this.cutLoop.length < 3) return { pieces: [], split: false }
    const plane = planeFromPoints(this.cutLoop.map((node) => node.world))
    if (!plane) throw new Error('Those nodes do not define a cut plane')
    this.checkpoint()
    const targets: THREE.Mesh[] = []
    this.modelRoot.traverse((child) => {
      if (child instanceof THREE.Mesh) targets.push(child)
    })
    const pieces: { id: string; label: string }[] = []
    let split = false
    for (const mesh of targets) {
      const halves = splitMeshByPlane(mesh, plane)
      if (halves.length < 2) {
        for (const geo of halves) geo.dispose()
        continue
      }
      split = true
      const parent = mesh.parent ?? this.modelRoot
      const sourceMat = mesh.material
      const pos = mesh.position.clone()
      const quat = mesh.quaternion.clone()
      const scale = mesh.scale.clone()
      mesh.removeFromParent()
      disposeMesh(mesh)
      for (const half of halves) {
        const islands = splitIslands(half)
        if (islands[0] !== half) half.dispose()
        for (const island of islands) {
          this.knifeSeq += 1
          const id = `piece-${this.knifeSeq}`
          const next = new THREE.Mesh(island, cloneMaterial(sourceMat))
          next.position.copy(pos)
          next.quaternion.copy(quat)
          next.scale.copy(scale)
          next.userData.partId = id
          next.userData.needsLabel = true
          next.userData.shape = guessShape(next)
          next.name = id
          parent.add(next)
          pieces.push({ id, label: '' })
        }
      }
    }
    this.clearCutLoop()
    this.tagParts()
    this.onParts?.(this.listParts())
    this.refreshNodeOverlay()
    return { pieces, split }
  }

  public getCutLoop(): CutLoopInfo {
    return { count: this.cutLoop.length, closed: this.cutClosed }
  }

  public clearCutLoop(): CutLoopInfo {
    this.cutLoop = []
    this.cutClosed = false
    this.syncCutPath()
    this.emitCutLoop()
    return this.getCutLoop()
  }

  public undoCutNode(): CutLoopInfo {
    this.cutClosed = false
    this.cutLoop.pop()
    this.syncCutPath()
    this.emitCutLoop()
    return this.getCutLoop()
  }

  public setEditing(tool: EditorTool): void {
    this.tool = tool
    const gizmo = tool === 'translate' || tool === 'rotate' || tool === 'scale'
    this.orbit.enabled = true
    this.orbit.mouseButtons.RIGHT = tool === 'points' || tool === 'cut' ? (-1 as THREE.MOUSE) : THREE.MOUSE.PAN
    this.brushCursor.visible = false
    if (tool !== 'points' && tool !== 'cut') {
      this.nodeHover = null
      this.nodeMarker.visible = false
      this.nodeCloud.visible = false
    } else {
      this.refreshNodeOverlay()
    }
    this.knife.visible = false
    if (tool !== 'cut' && tool !== 'orbit') this.clearCutLoop()
    else this.syncCutPath()
    if (gizmo || tool === 'points') {
      if (gizmo) this.transform.setMode(tool === 'rotate' ? 'rotate' : tool === 'scale' ? 'scale' : 'translate')
      this.attachGizmo()
    } else {
      this.transform.enabled = false
      this.transform.detach()
    }
  }

  public setBrush(radius: number, strength: number): void {
    this.brushRadius = radius
    this.brushStrength = strength
    this.brushCursor.scale.setScalar(radius)
  }

  public updatePart(id: string, patch: PartUpdatePatch): void {
    const geoKeys: (keyof PartGeometryFields)[] = [
      'taper',
      'arc',
      'bevel',
      'profile',
      'outline',
      'depth',
      'path',
      'radius',
      'closed',
      'csg',
    ]
    let geoChanged = patch.shape !== undefined
    for (const key of geoKeys) {
      if (key in patch) {
        geoChanged = true
        break
      }
    }
    const mirrorChanged = 'mirror' in patch

    this.modelRoot.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || child.userData.partId !== id || child.userData.mirrorOf) return
      const mat = child.material
      if (mat instanceof THREE.MeshStandardMaterial) {
        if (patch.color) mat.color.set(patch.color)
        if (patch.roughness != null) mat.roughness = patch.roughness
        if (patch.metalness != null) mat.metalness = patch.metalness
      }
      const prevGeo = readGeometryUserData(child)
      const nextGeo: PartGeometryFields = { ...prevGeo }
      for (const key of geoKeys) {
        if (key in patch) {
          const val = patch[key]
          if (val === undefined) delete nextGeo[key]
          else (nextGeo as Record<string, unknown>)[key] = val
        }
      }
      if (mirrorChanged) {
        if (patch.mirror) nextGeo.mirror = patch.mirror
        else delete nextGeo.mirror
      }
      if (patch.shape) child.userData.shape = patch.shape
      writeGeometryUserData(child, nextGeo)

      if (geoChanged) {
        const shape = PART_SHAPES.includes(child.userData.shape as PartShape)
          ? (child.userData.shape as PartShape)
          : 'box'
        const partSpec: ModelPart = {
          id,
          label: child.name || id,
          shape,
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          color: '#c47a4a',
          roughness: 0.72,
          metalness: 0.05,
          ...nextGeo,
        }
        const rebuilt = geometryFor(partSpec, this.lastSpec?.density ?? 'medium')
        child.geometry.dispose()
        child.geometry = rebuilt
        if (mat instanceof THREE.MeshStandardMaterial) {
          mat.side = needsDoubleSide(nextGeo) ? THREE.DoubleSide : THREE.FrontSide
          mat.needsUpdate = true
        }
        if (this.tool === 'points' || this.tool === 'cut') this.refreshNodeOverlay()
      }
    })
    if (geoChanged || mirrorChanged || patch.color || patch.roughness != null || patch.metalness != null) {
      this.syncMirrorFor(id, geoChanged || mirrorChanged)
    }
  }

  private findPrimaryMesh(id: string): THREE.Mesh | null {
    let found: THREE.Mesh | null = null
    this.modelRoot.traverse((child) => {
      if (found || !(child instanceof THREE.Mesh)) return
      if (child.userData.partId === id && !child.userData.mirrorOf) found = child
    })
    return found
  }

  private removeMirrorFor(id: string): void {
    const mirrorId = `${id}__mirror`
    const targets: THREE.Object3D[] = []
    this.modelRoot.traverse((child) => {
      if (child.userData.mirrorOf === id || child.userData.partId === mirrorId) {
        targets.push(child)
      }
    })
    for (const obj of targets) {
      obj.parent?.remove(obj)
      obj.traverse((sub) => {
        if (!(sub instanceof THREE.Mesh)) return
        sub.geometry.dispose()
        disposeMats(sub.material)
      })
    }
  }

  private syncMirrorFor(id: string, rebuildGeo = false): void {
    const sourceMesh = this.findPrimaryMesh(id)
    if (!sourceMesh) {
      this.removeMirrorFor(id)
      return
    }
    const geoFields = readGeometryUserData(sourceMesh)
    const axis = geoFields.mirror
    if (!axis) {
      this.removeMirrorFor(id)
      return
    }
    const sourcePivot = partHandle(sourceMesh)
    const mirrorId = `${id}__mirror`
    let mirrorPivot: THREE.Object3D | null = null
    let mirrorMesh: THREE.Mesh | null = null
    this.modelRoot.traverse((child) => {
      if (child.userData.partId === mirrorId && child.userData.partPivot) mirrorPivot = child
      if (child instanceof THREE.Mesh && child.userData.partId === mirrorId && child.userData.mirrorOf === id) {
        mirrorMesh = child
      }
    })
    if (!mirrorPivot || !mirrorMesh || rebuildGeo) {
      this.removeMirrorFor(id)
      const created = makeMirrorPivot(sourceMesh, sourcePivot, axis)
      const parent = sourcePivot.parent ?? this.modelRoot
      parent.add(created)
      return
    }
    const pivotTarget = mirrorPivot as THREE.Object3D
    const meshTarget = mirrorMesh as THREE.Mesh
    const expectedParent = sourcePivot.parent ?? this.modelRoot
    if (pivotTarget.parent !== expectedParent) expectedParent.add(pivotTarget)
    const mirrored = mirrorLocalTransform(sourcePivot.position, sourcePivot.rotation, axis)
    pivotTarget.position.copy(mirrored.position)
    pivotTarget.rotation.copy(mirrored.rotation)
    pivotTarget.scale.copy(sourcePivot.scale)

    meshTarget.position.copy(sourceMesh.position)
    if (axis === 'x') meshTarget.position.x = -sourceMesh.position.x
    else if (axis === 'y') meshTarget.position.y = -sourceMesh.position.y
    else meshTarget.position.z = -sourceMesh.position.z
    meshTarget.scale.copy(sourceMesh.scale)
    if (
      sourceMesh.material instanceof THREE.MeshStandardMaterial &&
      meshTarget.material instanceof THREE.MeshStandardMaterial
    ) {
      meshTarget.material.color.copy(sourceMesh.material.color)
      meshTarget.material.roughness = sourceMesh.material.roughness
      meshTarget.material.metalness = sourceMesh.material.metalness
      meshTarget.material.side = sourceMesh.material.side
    }
  }

  private syncAllMirrorsUnder(root: THREE.Object3D): void {
    const ids = new Set<string>()
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || child.userData.mirrorOf || !child.userData.partId) return
      if (readGeometryUserData(child).mirror) ids.add(String(child.userData.partId))
    })
    for (const id of ids) this.syncMirrorFor(id, false)
  }

  public bakeMirror(id: string): { id: string; label: string } | null {
    const sourceMesh = this.findPrimaryMesh(id)
    if (!sourceMesh) return null
    const mirrorId = `${id}__mirror`
    let mirrorPivot: THREE.Object3D | null = null
    let mirrorMesh: THREE.Mesh | null = null
    this.modelRoot.traverse((child) => {
      if (child.userData.partId === mirrorId && child.userData.partPivot) mirrorPivot = child
      if (child instanceof THREE.Mesh && child.userData.partId === mirrorId && child.userData.mirrorOf === id) {
        mirrorMesh = child
      }
    })
    if (!mirrorMesh) return null
    this.checkpoint()
    const used = new Set<string>()
    this.modelRoot.traverse((child) => {
      if (child.userData.partId) used.add(String(child.userData.partId))
    })
    let n = 1
    let nextId = `${id}-mirror`
    while (used.has(nextId)) {
      n += 1
      nextId = `${id}-mirror-${n}`
    }
    const nextLabel = `${sourceMesh.name || id} (mirror${n > 1 ? ` ${n}` : ''})`
    const mMesh = mirrorMesh as THREE.Mesh
    const prevGeo = readGeometryUserData(sourceMesh)
    const { mirror: _drop, ...restGeo } = prevGeo
    writeGeometryUserData(sourceMesh, restGeo)
    writeGeometryUserData(mMesh, restGeo)
    delete mMesh.userData.mirrorOf
    mMesh.userData.partId = nextId
    mMesh.name = nextLabel
    if (mirrorPivot) {
      const mPivot = mirrorPivot as THREE.Object3D
      delete mPivot.userData.mirrorOf
      mPivot.userData.partId = nextId
      mPivot.name = nextLabel
    }
    this.tagParts()
    this.onParts?.(this.listParts())
    this.selectedId = nextId
    this.selectedIds = [nextId]
    this.onSelectPart(nextId)
    this.attachGizmo()
    return { id: nextId, label: nextLabel }
  }

  public csgParts(aId: string, bId: string, op: CsgOpKind): boolean {
    if (aId === bId) return false
    const meshA = this.findPrimaryMesh(aId)
    const meshB = this.findPrimaryMesh(bId)
    if (!meshA || !meshB) return false
    this.checkpoint()
    this.modelRoot.updateMatrixWorld(true)
    const resultGeo = evaluateCsgGeometries(
      meshA.geometry,
      meshA.matrixWorld,
      meshB.geometry,
      meshB.matrixWorld,
      op,
    )
    const invA = new THREE.Matrix4().copy(meshA.matrixWorld).invert()
    resultGeo.applyMatrix4(invA)
    resultGeo.computeVertexNormals()
    meshA.geometry.dispose()
    meshA.geometry = resultGeo

    const prevFields = readGeometryUserData(meshA)
    writeGeometryUserData(meshA, prevFields.mirror ? { mirror: prevFields.mirror } : {})

    this.removeMirrorFor(bId)
    const handleB = partHandle(meshB)
    handleB.parent?.remove(handleB)
    meshB.geometry.dispose()
    disposeMats(meshB.material)

    this.syncMirrorFor(aId, true)
    this.tagParts()
    this.onParts?.(this.listParts())
    this.selectedId = aId
    this.selectedIds = [aId]
    this.onSelectPart(aId)
    this.attachGizmo()
    return true
  }

  public highlight(partId: string | null, ids: string[] = []): void {
    this.selectedId = partId
    this.selectedIds = ids.length ? ids : partId ? [partId] : []
    const lit = new Set(this.selectedIds)
    for (const id of this.selectedIds) {
      const handle = this.findHandle(id)
      if (!handle?.userData.isGroup) continue
      handle.traverse((child) => {
        if (child.userData.partId) lit.add(String(child.userData.partId))
      })
    }
    this.modelRoot.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      const mat = child.material
      if (!(mat instanceof THREE.MeshStandardMaterial)) return
      const id = String(child.userData.partId ?? '')
      const ownerId = child.userData.mirrorOf ? String(child.userData.mirrorOf) : id
      const on = lit.has(id) || lit.has(ownerId)
      const primary = id === partId
      mat.emissive.setHex(on ? 0x6a4a18 : 0x000000)
      mat.emissiveIntensity = primary ? 0.55 : on ? 0.28 : 0
    })
    this.attachGizmo()
    if (this.tool === 'points' || this.tool === 'cut') this.refreshNodeOverlay()
    if (this.ragdollOn) this.syncRagdoll()
    if (this.skeletonEdit) {
      const bone = partId ? this.bones().find((entry) => entry.partId === partId) : null
      const nextId = bone?.id ?? null
      if (nextId !== this.selectedBoneId) {
        this.selectedBoneId = nextId
        this.rebuildBoneOverlay()
        this.emitBones()
      }
    }
    this.focusSelection()
  }

  public groupSelection(ids: string[]): { id: string; label: string } | null {
    const unique = [...new Set(ids.filter(Boolean))]
    const handles = unique
      .map((id) => this.findHandle(id))
      .filter((node): node is THREE.Object3D => Boolean(node))
    const roots = handles.filter(
      (node) => !handles.some((other) => other !== node && this.isAncestor(other, node)),
    )
    if (roots.length < 1) return null
    this.checkpoint()
    const used = new Set<string>()
    this.modelRoot.traverse((child) => {
      if (child.userData.partId) used.add(String(child.userData.partId))
    })
    let n = 1
    let id = 'group'
    while (used.has(id)) {
      n += 1
      id = `group-${n}`
    }
    const label = n === 1 ? 'Group' : `Group ${n}`
    const parent = this.sharedParent(roots) ?? this.modelRoot
    parent.updateMatrixWorld(true)
    const box = new THREE.Box3()
    for (const node of roots) {
      node.updateMatrixWorld(true)
      box.expandByObject(node)
    }
    const center = box.getCenter(new THREE.Vector3())
    parent.worldToLocal(center)
    const pivot = makeGroupPivot({
      id,
      label,
      position: [center.x, center.y, center.z],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    })
    parent.add(pivot)
    for (const node of roots) this.reparentKeepWorld(node, pivot)
    this.tagParts()
    this.onParts?.(this.listParts())
    this.selectedId = id
    this.onSelectPart(id)
    this.attachGizmo()
    return { id, label }
  }

  public ungroup(id: string): boolean {
    const pivot = this.findHandle(id)
    if (!pivot?.userData.isGroup) return false
    this.checkpoint()
    const parent = pivot.parent ?? this.modelRoot
    const children = [...pivot.children]
    for (const child of children) this.reparentKeepWorld(child, parent)
    pivot.removeFromParent()
    this.tagParts()
    this.onParts?.(this.listParts())
    this.selectedId = children[0]?.userData.partId
      ? String(children[0].userData.partId)
      : null
    if (this.selectedId) this.onSelectPart(this.selectedId)
    this.attachGizmo()
    return true
  }

  public ground(): void {
    this.checkpoint()
    const target = this.findHandle(this.selectedId) ?? this.modelRoot
    target.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(target)
    if (box.isEmpty() || !isFiniteBox(box)) return
    this.applyWorldTranslation(target, new THREE.Vector3(0, -box.min.y, 0))
  }

  public recenter(): void {
    this.checkpoint()
    const target = this.findHandle(this.selectedId) ?? this.modelRoot
    target.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(target)
    if (box.isEmpty() || !isFiniteBox(box)) return
    const center = box.getCenter(new THREE.Vector3())
    const worldDelta = new THREE.Vector3(-center.x, 0, -center.z)
    if (!this.selectedId) worldDelta.y = -box.min.y
    this.applyWorldTranslation(target, worldDelta)
    this.focusKey = this.selectedId ? `part:${this.selectedId}` : 'model'
    this.frameCamera(target)
    if (this.followLive) this.captureFollowOffset()
  }

  public groundAndCenterModel(): void {
    this.checkpoint()
    this.modelRoot.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(this.modelRoot)
    if (box.isEmpty() || !isFiniteBox(box)) return
    const center = box.getCenter(new THREE.Vector3())
    const delta = new THREE.Vector3(-center.x, -box.min.y, -center.z)
    for (const child of this.modelRoot.children) {
      this.applyWorldTranslation(child, delta)
    }
    this.focusKey = 'model'
    this.frameCamera(this.modelRoot)
    if (this.followLive) this.captureFollowOffset()
  }

  public setFollowLive(on: boolean): void {
    this.followLive = on
    this.followHasOffset = false
    this.followDragging = false
    if (!on) return
    this.transform.detach()
    this.transform.enabled = false
    this.orbit.enabled = true
    this.captureFollowOffset()
  }

  private applyWorldTranslation(object: THREE.Object3D, worldDelta: THREE.Vector3): void {
    if (worldDelta.lengthSq() < 1e-12) return
    object.updateMatrixWorld(true)
    const worldPos = new THREE.Vector3()
    object.getWorldPosition(worldPos)
    worldPos.add(worldDelta)
    if (object.parent) {
      object.parent.worldToLocal(worldPos)
      object.position.copy(worldPos)
    } else {
      object.position.add(worldDelta)
    }
    object.updateMatrixWorld(true)
  }

  private frameCamera(target: THREE.Object3D): void {
    this.focusGoal = null
    const pose = this.framePoseForObject(target)
    if (!pose) return
    this.orbit.target.copy(pose.target)
    this.camera.position.copy(pose.position)
    this.camera.lookAt(pose.target)
    this.orbit.update()
    if (this.followLive) this.captureFollowOffset()
  }

  private framePoseForObject(target: THREE.Object3D): { target: THREE.Vector3; position: THREE.Vector3 } | null {
    target.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(target)
    if (box.isEmpty() || !isFiniteBox(box)) return null
    return this.framePoseForBox(box)
  }

  private framePoseForBox(box: THREE.Box3, minDist = 1.2): { target: THREE.Vector3; position: THREE.Vector3 } | null {
    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    const maxDim = Math.max(size.x, size.y, size.z, 0.08)
    const fov = (this.camera.fov * Math.PI) / 180
    const dist = Math.max((maxDim * 0.72) / Math.tan(fov / 2) * 1.15, minDist)
    const offset = this.camera.position.clone().sub(this.orbit.target)
    if (offset.lengthSq() < 1e-8) offset.set(2.4, 1.8, 3.4)
    offset.setLength(dist)
    return { target: center, position: center.clone().add(offset) }
  }

  private beginFramePose(pose: { target: THREE.Vector3; position: THREE.Vector3 } | null): void {
    if (!pose) return
    this.focusGoal = { target: pose.target.clone(), position: pose.position.clone() }
  }

  private focusSelection(): void {
    if (this.followLive || this.ragdollOn) return
    if (this.tool === 'points' && this.nodeSel) {
      const key = `node:${this.nodeSel.mesh.uuid}:${this.nodeSel.indices.join('-')}`
      if (key === this.focusKey) return
      this.focusKey = key
      const box = new THREE.Box3().setFromCenterAndSize(this.nodeSel.world, new THREE.Vector3(0.28, 0.28, 0.28))
      this.beginFramePose(this.framePoseForBox(box, 0.7))
      return
    }
    if (this.skeletonEdit && this.selectedBoneId) {
      const bone = this.boneById(this.selectedBoneId)
      const handle = bone ? this.findHandle(bone.partId) : null
      if (bone && handle) {
        const key = `bone:${bone.id}`
        if (key === this.focusKey) return
        this.focusKey = key
        handle.updateMatrixWorld(true)
        this.boneTmpA.set(bone.head[0], bone.head[1], bone.head[2])
        handle.localToWorld(this.boneTmpA)
        this.boneTmpB.set(bone.tail[0], bone.tail[1], bone.tail[2])
        handle.localToWorld(this.boneTmpB)
        const box = new THREE.Box3().setFromPoints([this.boneTmpA, this.boneTmpB])
        box.expandByScalar(Math.max(0.08, this.boneTmpA.distanceTo(this.boneTmpB) * 0.25))
        this.beginFramePose(this.framePoseForBox(box, 0.85))
        return
      }
    }
    if (this.selectedId) {
      const key = `part:${this.selectedId}`
      if (key === this.focusKey) return
      const handle = this.findHandle(this.selectedId)
      if (!handle) return
      this.focusKey = key
      this.beginFramePose(this.framePoseForObject(handle))
      return
    }
    if (this.focusKey === 'model') return
    this.focusKey = 'model'
    this.beginFramePose(this.framePoseForObject(this.modelRoot))
  }

  private tickFocus(dt: number): void {
    if (!this.focusGoal || this.followDragging || this.transform.dragging) return
    const k = 1 - Math.exp(-dt * 10)
    this.orbit.target.lerp(this.focusGoal.target, k)
    this.camera.position.lerp(this.focusGoal.position, k)
    if (
      this.orbit.target.distanceToSquared(this.focusGoal.target) < 1e-6 &&
      this.camera.position.distanceToSquared(this.focusGoal.position) < 1e-5
    ) {
      this.orbit.target.copy(this.focusGoal.target)
      this.camera.position.copy(this.focusGoal.position)
      this.focusGoal = null
    }
    this.camera.lookAt(this.orbit.target)
  }

  private liveFollowAnchor(): { center: THREE.Vector3; facing: THREE.Quaternion } {
    this.modelRoot.updateMatrixWorld(true)
    const hips = this.findHandle('hips')
    const head = this.findHandle('head')
    if (hips) {
      hips.getWorldPosition(this.followCenter)
      if (head) {
        head.getWorldPosition(this.followDelta)
        this.followCenter.y = this.followCenter.y * 0.35 + this.followDelta.y * 0.65
      } else {
        this.followCenter.y += 0.45
      }
      hips.getWorldQuaternion(this.followFacing)
    } else {
      const box = new THREE.Box3().setFromObject(this.modelRoot)
      box.getCenter(this.followCenter)
      this.followFacing.identity()
    }
    this.followYaw.setFromQuaternion(this.followFacing, 'YXZ')
    this.followYaw.x = 0
    this.followYaw.z = 0
    this.followFacing.setFromEuler(this.followYaw)
    return { center: this.followCenter, facing: this.followFacing }
  }

  private captureFollowOffset(): void {
    const { center, facing } = this.liveFollowAnchor()
    this.followLocalOffset.copy(this.camera.position).sub(this.orbit.target)
    if (this.followLocalOffset.lengthSq() < 1e-8) this.followLocalOffset.copy(this.camera.position).sub(center)
    this.followInv.copy(facing).invert()
    this.followLocalOffset.applyQuaternion(this.followInv)
    this.followHasOffset = this.followLocalOffset.lengthSq() > 1e-8
  }

  private followLiveCharacter(): void {
    if (this.followDragging) {
      this.captureFollowOffset()
      return
    }
    if (!this.followHasOffset) this.captureFollowOffset()
    if (!this.followHasOffset) return
    const { center, facing } = this.liveFollowAnchor()
    this.orbit.target.lerp(center, 0.22)
    this.followDesired.copy(this.followLocalOffset).applyQuaternion(facing).add(this.orbit.target)
    this.camera.position.lerp(this.followDesired, 0.22)
  }

  public capturePng(): string {
    return this.renderer.domElement.toDataURL('image/png')
  }

  public captureSpec(base?: ModelSpec | null): ModelSpec | null {
    const byId = new Map((base?.parts ?? []).map((part) => [part.id, part]))
    const parts: ModelPart[] = []
    const groups: ModelGroup[] = []
    this.modelRoot.traverse((child) => {
      if (child.userData.isGroup && child.userData.partId) {
        const ancestor = child.parent
        const parentId =
          ancestor && ancestor !== this.modelRoot && ancestor.userData.partId
            ? String(ancestor.userData.partId)
            : undefined
        groups.push({
          id: String(child.userData.partId),
          label: child.name || String(child.userData.partId),
          parent: parentId,
          position: [child.position.x, child.position.y, child.position.z],
          rotation: [child.rotation.x, child.rotation.y, child.rotation.z],
          scale: [child.scale.x, child.scale.y, child.scale.z],
        })
        return
      }
      if (!(child instanceof THREE.Mesh) || !child.userData.partId || child.userData.mirrorOf) return
      const id = String(child.userData.partId)
      const prior = byId.get(id)
      const mat = child.material
      const color =
        mat instanceof THREE.MeshStandardMaterial ? `#${mat.color.getHexString()}` : prior?.color ?? '#c47a4a'
      const shape = PART_SHAPES.includes(child.userData.shape as PartShape)
        ? (child.userData.shape as PartShape)
        : prior?.shape ?? guessShape(child)
      const handle = partHandle(child)
      const ancestor = handle.parent
      const parentId =
        ancestor && ancestor !== this.modelRoot && ancestor.userData.partId
          ? String(ancestor.userData.partId)
          : undefined
      const geoFields = readGeometryUserData(child)
      parts.push({
        id,
        label: child.name || prior?.label || id,
        shape,
        parent: parentId,
        position: [handle.position.x, handle.position.y, handle.position.z],
        rotation: [handle.rotation.x, handle.rotation.y, handle.rotation.z],
        scale: [
          Math.max(0.04, child.scale.x * (handle === child ? 1 : handle.scale.x)),
          Math.max(0.04, child.scale.y * (handle === child ? 1 : handle.scale.y)),
          Math.max(0.04, child.scale.z * (handle === child ? 1 : handle.scale.z)),
        ],
        color,
        roughness: mat instanceof THREE.MeshStandardMaterial ? mat.roughness : prior?.roughness ?? 0.7,
        metalness: mat instanceof THREE.MeshStandardMaterial ? mat.metalness : prior?.metalness ?? 0.05,
        role: isHumanoidRole(child.userData.role)
          ? (child.userData.role as HumanoidRole)
          : isHumanoidRole(handle.userData.role)
            ? (handle.userData.role as HumanoidRole)
            : prior?.role,
        anchor: (child.userData.anchor as PartAnchor | undefined) ?? (handle.userData.anchor as PartAnchor | undefined) ?? prior?.anchor,
        ...geoFields,
      })
    })
    if (!parts.length) return base ?? null
    const keptGroups = groups.length ? groups : base?.groups
    return bindSkeleton({
      name: base?.name || 'model',
      kind: base?.kind || 'character',
      style: base?.style || 'clay',
      density: base?.density || 'medium',
      parts,
      ...(keptGroups?.length ? { groups: keptGroups } : {}),
      skeleton: this.lastSpec?.skeleton ?? base?.skeleton,
      ...(base?.poses?.length ? { poses: base.poses } : {}),
    })
  }

  private specForFile(name?: string): ModelSpec | null {
    const captured = this.captureSpec(this.lastSpec)
    if (!captured && !this.lastSpec) return null
    const spec = captured ?? this.lastSpec
    if (!spec) return null
    const poses = this.lastSpec?.poses ?? spec.poses
    const groups = spec.groups?.length ? spec.groups : this.lastSpec?.groups
    return {
      ...spec,
      name: name?.trim() || spec.name,
      skeleton: this.lastSpec?.skeleton ?? spec.skeleton,
      ...(groups?.length ? { groups } : {}),
      ...(poses?.length ? { poses } : {}),
    }
  }

  private extrasForFile(name?: string) {
    const spec = this.specForFile(name)
    if (!spec) return null
    let rest = this.restJoints
    if (!rest.length) rest = this.captureLivePose()
    if (!rest.length) rest = this.restFromSpec(spec)
    if (rest.length && !this.restJoints.length) this.restJoints = rest
    return packMeshbenchExtras({
      spec,
      rest,
      clip: this.serializeClip(),
    })
  }

  private serializeClip(): SavedClip | undefined {
    if (!this.animKeys.length) return undefined
    this.flushLiveToSelected()
    return {
      playhead: this.animPlayhead,
      selectedId: this.animSelected,
      seq: this.animSeq,
      keys: this.animKeys.map((key) => ({
        id: key.id,
        time: key.time,
        joints: key.joints,
        meshes: key.meshes.map((mesh) => ({
          partId: mesh.partId,
          position: mesh.position,
          quaternion: mesh.quaternion,
          scale: mesh.scale,
        })),
      })),
    }
  }

  private restoreClip(clip: SavedClip): void {
    this.animKeys = clip.keys.map((key) => ({
      id: key.id,
      time: key.time,
      joints: key.joints,
      meshes: (key.meshes ?? []).map((mesh) => ({
        ...mesh,
        positions: new Float32Array(),
      })),
    }))
    this.animSeq = clip.seq || this.animKeys.length
    this.animSelected = clip.selectedId
    this.animPlayhead = clip.playhead
    this.animPlaying = false
    const selected = this.animKeys.find((key) => key.id === this.animSelected) ?? this.animKeys[0]
    if (selected) this.applyKey(selected)
    this.emitClip()
  }

  private prepareExportRoot(): THREE.Group {
    const spec = this.specForFile()
    const extras = this.extrasForFile(spec?.name)
    const root = objectHasVisibleMesh(this.modelRoot)
      ? deepCloneGroup(this.modelRoot)
      : spec
        ? buildGroupFromSpec(spec)
        : deepCloneGroup(this.modelRoot)
    this.applyExportMaterials(root, spec)
    sanitizeExportUserData(root)
    if (spec) applySpecUserData(root, spec)
    if (extras) root.userData[MESHBENCH_KEY] = extras
    if (spec?.name) root.name = spec.name
    return root
  }

  private applyExportMaterials(root: THREE.Object3D, spec?: ModelSpec | null): void {
    const byId = new Map((spec?.parts ?? []).map((part) => [part.id, part]))
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || child.userData.skeletonOverlay) return
      const fileMat = child.userData.fileMat
      if (isExportableMaterial(fileMat) || isExportableMaterialList(fileMat)) {
        child.material = fileMat
        return
      }
      if (isExportableMaterial(child.material) || isExportableMaterialList(child.material)) return
      const part = byId.get(String(child.userData.partId ?? ''))
      child.material = new THREE.MeshStandardMaterial({
        color: part?.color ?? '#c47a4a',
        roughness: part?.roughness ?? 0.72,
        metalness: part?.metalness ?? 0.05,
        side: THREE.DoubleSide,
      })
    })
  }

  public exportGlb(): Promise<Blob> {
    return this.exportAs('glb')
  }

  public exportAs(ext: ModelExt): Promise<Blob> {
    if (ext === 'obj') {
      const text = new OBJExporter().parse(this.modelRoot)
      return Promise.resolve(new Blob([text], { type: 'model/obj' }))
    }
    if (this.animKeys.length >= 2 && ext === 'glb') return this.exportAnimatedGlb()
    const root = this.prepareExportRoot()
    return new Promise((resolve, reject) => {
      new GLTFExporter().parse(
        root,
        (result) => {
          disposeGroup(root)
          if (ext === 'glb') {
            if (result instanceof ArrayBuffer) {
              resolve(new Blob([result], { type: 'model/gltf-binary' }))
              return
            }
            reject(new Error('Expected a binary GLB'))
            return
          }
          if (result instanceof ArrayBuffer) {
            reject(new Error('Expected glTF JSON'))
            return
          }
          resolve(new Blob([JSON.stringify(result)], { type: 'model/gltf+json' }))
        },
        (err) => {
          disposeGroup(root)
          reject(err)
        },
        { binary: ext === 'glb' },
      )
    })
  }

  public getClip(): ClipInfo {
    return {
      playing: this.animPlaying,
      playhead: this.animPlayhead,
      duration: clipDuration(this.animKeys, this.animPlayhead),
      selectedId: this.animSelected,
      keys: this.animKeys.map((key) => ({ id: key.id, time: key.time })),
    }
  }

  public addAnimFrame(): ClipInfo {
    this.animPlaying = false
    this.flushLiveToSelected()
    const pose = this.captureAnimPose()
    if (!pose.length) return this.emitClip()
    const joints = this.captureSkeletalPose()
    if (!this.animKeys.length) {
      this.animSeq += 1
      const id = `frame-${this.animSeq}`
      this.animKeys = [{ id, time: 0, meshes: pose, joints }]
      this.animSelected = id
      this.animPlayhead = 0
      return this.emitClip()
    }
    const onKey = this.animKeys.find((key) => Math.abs(key.time - this.animPlayhead) < 1e-3)
    if (onKey) {
      this.animSeq += 1
      const time = this.lastAnimTime() + 0.25
      const id = `frame-${this.animSeq}`
      this.animKeys.push({ id, time, meshes: pose, joints })
      this.animKeys.sort((a, b) => a.time - b.time)
      this.animSelected = id
      this.animPlayhead = time
      this.applyKey({ id, time, meshes: pose, joints })
      return this.emitClip()
    }
    this.animSeq += 1
    const id = `frame-${this.animSeq}`
    this.animKeys.push({ id, time: this.animPlayhead, meshes: pose, joints })
    this.animKeys.sort((a, b) => a.time - b.time)
    this.animSelected = id
    return this.emitClip()
  }

  public updateAnimFrame(): ClipInfo {
    this.animPlaying = false
    this.flushLiveToSelected()
    return this.emitClip()
  }

  public deleteAnimFrame(id: string): ClipInfo {
    this.animPlaying = false
    this.animKeys = this.animKeys.filter((key) => key.id !== id)
    if (this.animSelected === id) this.animSelected = this.animKeys[0]?.id ?? null
    const selected = this.animKeys.find((key) => key.id === this.animSelected)
    if (selected) {
      this.animPlayhead = selected.time
      this.applyKey(selected)
    }
    return this.emitClip()
  }

  public selectAnimFrame(id: string): ClipInfo {
    this.animPlaying = false
    this.flushLiveToSelected()
    const key = this.animKeys.find((item) => item.id === id)
    if (!key) return this.emitClip()
    this.animSelected = key.id
    this.animPlayhead = key.time
    this.applyKey(key)
    return this.emitClip()
  }

  public setAnimPlayhead(time: number): ClipInfo {
    const next = Math.max(0, time)
    if (!this.animPlaying) this.flushLiveToSelected()
    this.animPlaying = false
    this.animPlayhead = next
    const exact = this.animKeys.find((key) => Math.abs(key.time - next) < 1e-3)
    this.animSelected = exact?.id ?? this.animSelected
    this.applyInterpolated(next)
    return this.emitClip()
  }

  public playAnim(): ClipInfo {
    if (this.animKeys.length < 2) return this.emitClip()
    this.flushLiveToSelected()
    this.animPlaying = true
    return this.emitClip()
  }

  public pauseAnim(): ClipInfo {
    this.animPlaying = false
    return this.emitClip()
  }

  public exportAnimatedGlb(): Promise<Blob> {
    this.flushLiveToSelected()
    if (this.animKeys.length < 2) {
      return Promise.reject(new Error('Add at least two frames before exporting an animation'))
    }
    const extras = this.extrasForFile()
    const root = this.buildAnimatedExport()
    const clips = root.userData.clips as THREE.AnimationClip[] | undefined
    this.applyExportMaterials(root, this.lastSpec)
    sanitizeExportUserData(root)
    if (this.lastSpec) applySpecUserData(root, this.lastSpec)
    if (extras) root.userData[MESHBENCH_KEY] = extras
    return new Promise((resolve, reject) => {
      new GLTFExporter().parse(
        root,
        (result) => {
          disposeGroup(root)
          if (result instanceof ArrayBuffer) {
            resolve(new Blob([result], { type: 'model/gltf-binary' }))
            return
          }
          reject(new Error('Expected a binary GLB'))
        },
        (err) => {
          disposeGroup(root)
          reject(err)
        },
        { binary: true, animations: clips ?? [] },
      )
    })
  }

  public async loadFile(input: File | File[]): Promise<{ spec?: ModelSpec; hasTextures: boolean }> {
    const files = Array.isArray(input) ? input : [input]
    if (!files.length) throw new Error('No files to import')
    let primary = files[0]
    let kind = await sniffModel(primary)
    for (const file of files) {
      const next = await sniffModel(file)
      if (next && next !== 'json') {
        primary = file
        kind = next
        break
      }
    }
    if (!kind) throw new Error('Use a GLB, GLTF, OBJ, or Meshbench JSON file')
    this.revokeImportUrls()
    if (kind === 'json') {
      const raw = JSON.parse(await primary.text()) as ModelSpec
      if (!raw || !Array.isArray(raw.parts) || raw.parts.length === 0) {
        throw new Error('That JSON file is not a Meshbench model')
      }
      this.clearModel()
      this.restJoints = []
      this.lastSpec = bindSkeleton(raw)
      this.fitIn(buildGroupFromSpec(this.lastSpec))
      return { spec: this.lastSpec, hasTextures: false }
    }
    const { object: parsed, payload } = await this.parseImport(primary, kind, files)
    const spec = payload?.spec ? bindSkeleton(payload.spec) : null
    const object = spec && !objectHasVisibleMesh(parsed) ? buildGroupFromSpec(spec) : parsed
    this.clearModel()
    this.restJoints = []
    this.lastSpec = spec
    this.fitIn(object, { preserve: Boolean(spec) })
    if (payload?.rest?.length) this.restJoints = payload.rest
    else if (!this.restJoints.length && this.lastSpec) this.restJoints = this.restFromSpec(this.lastSpec)
    if (payload?.clip) this.restoreClip(payload.clip)
    return { spec: this.lastSpec ?? undefined, hasTextures: this.hasFileTextures }
  }

  public dispose(): void {
    this.disposed = true
    this.ragdoll.stop()
    cancelAnimationFrame(this.frame)
    window.removeEventListener('resize', this.onResize)
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown, true)
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove)
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp)
    this.renderer.domElement.removeEventListener('lostpointercapture', this.onPointerUp)
    this.renderer.domElement.removeEventListener('contextmenu', this.onContextMenu)
    this.orbit.dispose()
    this.transform.dispose()
    this.revokeImportUrls()
    this.nodeMarker.geometry.dispose()
    ;(this.nodeMarker.material as THREE.Material).dispose()
    this.nodeCloud.geometry.dispose()
    ;(this.nodeCloud.material as THREE.Material).dispose()
    this.cutPath.geometry.dispose()
    ;(this.cutPath.material as THREE.Material).dispose()
    this.cutDots.geometry.dispose()
    ;(this.cutDots.material as THREE.Material).dispose()
    this.cutPlane.geometry.dispose()
    ;(this.cutPlane.material as THREE.Material).dispose()
    this.knife.geometry.dispose()
    ;(this.knife.material as THREE.Material).dispose()
    this.clearBoneOverlay()
    this.boneShaftGeo.dispose()
    this.boneJointGeo.dispose()
    for (const child of [...this.knife.children]) {
      if (child instanceof THREE.LineSegments) {
        child.geometry.dispose()
        ;(child.material as THREE.Material).dispose()
      }
    }
    this.renderer.dispose()
    this.renderer.domElement.remove()
    for (const group of [...this.past, ...this.future]) disposeGroup(group)
    this.past = []
    this.future = []
  }

  private fitIn(object: THREE.Object3D, opts?: { preserve?: boolean }): void {
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      child.visible = true
      child.frustumCulled = false
      child.geometry.computeBoundingBox()
      child.geometry.computeBoundingSphere()
      if (Array.isArray(child.material)) {
        child.material.forEach((mat) => {
          mat.side = THREE.DoubleSide
        })
      } else if (child.material) {
        child.material.side = THREE.DoubleSide
      }
    })
    this.modelRoot.add(object)
    object.updateMatrixWorld(true)
    const box = new THREE.Box3()
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      const next = new THREE.Box3().setFromObject(child)
      if (!isFiniteBox(next)) return
      box.union(next)
    })
    if (box.isEmpty() || !isFiniteBox(box)) {
      this.modelRoot.remove(object)
      throw new Error('That file has no visible mesh')
    }
    if (!opts?.preserve) {
      const size = box.getSize(new THREE.Vector3())
      const maxDim = Math.max(size.x, size.y, size.z, 0.01)
      const scale = 2.2 / maxDim
      this.modelRoot.scale.setScalar(Number.isFinite(scale) && scale > 0 ? Math.min(scale, 80) : 1)
      this.modelRoot.updateMatrixWorld(true)
      const fitted = new THREE.Box3().setFromObject(this.modelRoot)
      if (!fitted.isEmpty() && isFiniteBox(fitted)) {
        const fittedCenter = fitted.getCenter(new THREE.Vector3())
        this.applyWorldTranslation(
          this.modelRoot,
          new THREE.Vector3(-fittedCenter.x, -fitted.min.y, -fittedCenter.z),
        )
      }
    }
    this.frameCamera(this.modelRoot)
    this.focusKey = 'model'
    this.stampFileMaterials(object)
    this.applyTextureMode()
    this.tagParts()
    this.onParts?.(this.listParts())
    this.attachGizmo()
    if (!opts?.preserve || !this.restJoints.length) {
      this.restJoints = this.captureLivePose()
      if (!this.restJoints.length) this.restJoints = this.restFromSpec(this.lastSpec)
    }
    if (this.tool === 'points' || this.tool === 'cut') this.refreshNodeOverlay()
  }

  private async parseImport(
    primary: File,
    kind: 'glb' | 'gltf' | 'obj',
    files: File[],
  ): Promise<{
    object: THREE.Object3D
    payload?: { spec: ModelSpec; rest?: JointPose[]; clip?: SavedClip }
  }> {
    const bag = this.fileManager(files)
    try {
      if (kind === 'obj') {
        const mtlFile =
          files.find((file) => file.name.toLowerCase().endsWith('.mtl')) ??
          files.find((file) => file.name.toLowerCase() === primary.name.replace(/\.obj$/i, '.mtl').toLowerCase())
        const loader = new OBJLoader(bag.manager)
        if (mtlFile) {
          const materials = new MTLLoader(bag.manager).parse(await mtlFile.text(), '')
          materials.preload()
          await bag.ready()
          loader.setMaterials(materials)
        }
        const object = loader.parse(await primary.text())
        await bag.ready()
        if (!mtlFile) {
          object.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.material = new THREE.MeshStandardMaterial({ color: 0xc47a4a, roughness: 0.7 })
            }
          })
        }
        return { object }
      }
      const loader = new GLTFLoader(bag.manager)
      const gltf = await loader.parseAsync(await primary.arrayBuffer(), '')
      await bag.ready()
      const payload = specFromObject(gltf.scene) ?? unpackMeshbenchExtras(gltf.userData)
      const object = unwrapLoadedRoot(gltf.scene)
      if (payload) applySpecUserData(object, payload.spec)
      return { object, payload: payload ?? undefined }
    } catch (error) {
      bag.dispose()
      throw error
    }
  }

  private fileManager(files: File[]) {
    const byName = new Map(
      files.map((file) => [file.name.replace(/\\/g, '/').split('/').pop()!.toLowerCase(), file]),
    )
    const urls: string[] = []
    let started = 0
    let ended = 0
    let settle: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      settle = resolve
    })
    const manager = new THREE.LoadingManager()
    manager.setURLModifier((url) => {
      const name = url.split(/[?#]/)[0].split(/[\\/]/).pop()?.toLowerCase()
      if (!name) return url
      const file = byName.get(name)
      if (!file) return url
      const blob = URL.createObjectURL(file)
      urls.push(blob)
      this.importUrls.push(blob)
      return blob
    })
    const start = manager.itemStart.bind(manager)
    const end = manager.itemEnd.bind(manager)
    manager.itemStart = (url) => {
      started += 1
      start(url)
    }
    manager.itemEnd = (url) => {
      end(url)
      ended += 1
      if (ended >= started) settle()
    }
    manager.onLoad = () => settle()
    manager.onError = () => {
      ended += 1
      if (ended >= started) settle()
    }
    return {
      manager,
      ready: () => (started === 0 ? Promise.resolve() : gate),
      dispose: () => {
        for (const url of urls) URL.revokeObjectURL(url)
      },
    }
  }

  private stampFileMaterials(object: THREE.Object3D): void {
    this.hasFileTextures = false
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      const current = child.material
      child.userData.fileMat = current
      child.userData.plainMat = makePlainMaterials(current)
      if (materialsHaveTexture(current)) this.hasFileTextures = true
    })
  }

  private applyTextureMode(): void {
    this.modelRoot.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      const next = this.showTextures && this.hasFileTextures ? child.userData.fileMat : child.userData.plainMat
      if (next) child.material = next
    })
  }

  private revokeImportUrls(): void {
    for (const url of this.importUrls) URL.revokeObjectURL(url)
    this.importUrls = []
  }

  private clearModel(): void {
    this.ragdoll.stop()
    this.resetAnim()
    this.transform.detach()
    this.nodeSel = null
    this.nodeHover = null
    this.nodeMarker.visible = false
    this.nodeCloud.visible = false
    this.hasFileTextures = false
    this.clearCutLoop()
    while (this.modelRoot.children.length) this.modelRoot.remove(this.modelRoot.children[0])
    this.modelRoot.scale.set(1, 1, 1)
    this.modelRoot.position.set(0, 0, 0)
    this.modelRoot.rotation.set(0, 0, 0)
    this.clearBoneOverlay()
  }

  private onResize = (): void => {
    const w = this.mount.clientWidth || 640
    const h = this.mount.clientHeight || 480
    this.camera.aspect = w / Math.max(h, 1)
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h)
  }

  private resetAnim(): void {
    this.animKeys = []
    this.animPlayhead = 0
    this.animPlaying = false
    this.animSelected = null
    this.mocapRecording = false
    this.emitClip()
  }

  private emitClip(): ClipInfo {
    const info = this.getClip()
    this.onClipChange?.(info)
    return info
  }

  private emitCutLoop(): CutLoopInfo {
    const info = this.getCutLoop()
    this.onCutLoopChange?.(info)
    return info
  }

  private addCutNode(pick: VertPick): void {
    if (this.cutClosed) return
    const point = pick.world.clone()
    const last = this.cutLoop[this.cutLoop.length - 1]
    if (last && last.world.distanceTo(point) < 0.012) return
    const first = this.cutLoop[0]
    if (first && this.cutLoop.length >= 3 && first.world.distanceTo(point) < 0.045) {
      this.cutClosed = true
      this.syncCutPath()
      this.emitCutLoop()
      return
    }
    this.cutLoop.push({ world: point, mesh: pick.mesh })
    this.syncCutPath()
    this.emitCutLoop()
  }

  private syncCutPath(): void {
    const nodes = this.cutLoop
    if (!nodes.length || (this.tool !== 'cut' && this.tool !== 'orbit')) {
      this.cutPath.visible = false
      this.cutDots.visible = false
      this.cutPlane.visible = false
      return
    }
    const line: THREE.Vector3[] = []
    const segs = this.cutClosed && nodes.length > 1 ? nodes.length : nodes.length - 1
    for (let i = 0; i < segs; i++) {
      const a = nodes[i]
      const b = nodes[(i + 1) % nodes.length]
      const path = this.surfacePath(a, b)
      if (!line.length) line.push(path[0])
      for (let k = 1; k < path.length; k++) line.push(path[k])
    }
    this.cutPath.geometry.dispose()
    this.cutPath.geometry = new THREE.BufferGeometry().setFromPoints(line.length ? line : nodes.map((n) => n.world))
    this.cutDots.geometry.dispose()
    this.cutDots.geometry = new THREE.BufferGeometry().setFromPoints(nodes.map((n) => n.world))
    this.cutPath.visible = true
    this.cutDots.visible = true
    this.syncCutPlane(nodes.map((n) => n.world))
  }

  private syncCutPlane(points: THREE.Vector3[]): void {
    const plane = points.length >= 3 ? planeFromPoints(points) : null
    if (!plane) {
      this.cutPlane.visible = false
      return
    }
    const origin = new THREE.Vector3()
    for (const p of points) origin.add(p)
    origin.multiplyScalar(1 / points.length)
    let span = 0.4
    for (const p of points) span = Math.max(span, p.distanceTo(origin) * 2.4)
    this.cutPlane.position.copy(origin)
    this.cutPlane.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), plane.normal)
    this.cutPlane.scale.set(span, span, 1)
    this.cutPlane.visible = true
  }

  private surfacePath(
    a: { world: THREE.Vector3; mesh: THREE.Mesh },
    b: { world: THREE.Vector3; mesh: THREE.Mesh },
  ): THREE.Vector3[] {
    if (a.world.distanceToSquared(b.world) < 1e-8) return [a.world.clone()]
    if (a.mesh === b.mesh) {
      const along = geodesicOnMesh(a.mesh, a.world, b.world)
      if (along.length >= 2) return along
    }
    return [a.world.clone(), b.world.clone()]
  }

  private lastAnimTime(): number {
    let max = 0
    for (const key of this.animKeys) max = Math.max(max, key.time)
    return max
  }

  private tickAnim(dt: number): void {
    const duration = clipDuration(this.animKeys)
    if (duration <= 0) return
    this.animPlayhead += dt
    if (this.animPlayhead >= duration) this.animPlayhead %= duration
    this.applyInterpolated(this.animPlayhead)
    this.onClipChange?.(this.getClip())
  }

  private flushLiveToSelected(): void {
    if (this.mocapRecording || this.animPlaying || !this.animSelected) return
    const key = this.animKeys.find((item) => item.id === this.animSelected)
    if (!key || Math.abs(key.time - this.animPlayhead) > 1e-3) return
    const pose = this.captureAnimPose()
    if (pose.length) key.meshes = pose
    const joints = this.captureSkeletalPose()
    if (joints.length) key.joints = joints
  }

  private captureAnimPose(): AnimPoseMesh[] {
    const meshes: AnimPoseMesh[] = []
    this.modelRoot.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.userData.partId) return
      const pos = child.geometry.getAttribute('position')
      if (!pos) return
      const handle = partHandle(child)
      meshes.push({
        partId: String(child.userData.partId),
        position: [handle.position.x, handle.position.y, handle.position.z],
        quaternion: [handle.quaternion.x, handle.quaternion.y, handle.quaternion.z, handle.quaternion.w],
        scale: [handle.scale.x, handle.scale.y, handle.scale.z],
        positions: new Float32Array(pos.array as ArrayLike<number>),
      })
    })
    return meshes
  }

  public captureSkeletalPose(): JointPose[] {
    const joints: JointPose[] = []
    this.modelRoot.traverse((child) => {
      if (!child.userData.partPivot || !isHumanoidRole(child.userData.role)) return
      const role = child.userData.role as HumanoidRole
      joints.push({
        id: String(child.userData.partId),
        quaternion: [child.quaternion.x, child.quaternion.y, child.quaternion.z, child.quaternion.w],
        ...(role === 'hips'
          ? { position: [child.position.x, child.position.y, child.position.z] as [number, number, number] }
          : {}),
      })
    })
    return joints
  }

  public captureLivePose(): JointPose[] {
    const joints: JointPose[] = []
    this.modelRoot.traverse((child) => {
      if (!child.userData.partPivot && !child.userData.isGroup) return
      const id = child.userData.partId ? String(child.userData.partId) : ''
      if (!id) return
      joints.push({
        id,
        quaternion: [child.quaternion.x, child.quaternion.y, child.quaternion.z, child.quaternion.w],
        position: [child.position.x, child.position.y, child.position.z],
        scale: [child.scale.x, child.scale.y, child.scale.z],
      })
    })
    return joints
  }

  private restFromSpec(spec: ModelSpec | null): JointPose[] {
    if (!spec) return []
    const euler = new THREE.Euler()
    const quat = new THREE.Quaternion()
    const poses: JointPose[] = []
    const seen = new Set<string>()
    const push = (
      id: string,
      position: [number, number, number],
      rotation: [number, number, number],
      scale?: [number, number, number],
    ) => {
      euler.set(rotation[0], rotation[1], rotation[2], 'XYZ')
      quat.setFromEuler(euler)
      const pose: JointPose = {
        id,
        quaternion: [quat.x, quat.y, quat.z, quat.w],
        position: [...position],
      }
      if (scale) pose.scale = [...scale]
      poses.push(pose)
      seen.add(id)
    }
    for (const joint of spec.skeleton?.joints ?? []) {
      const part = spec.parts.find((entry) => entry.id === joint.id)
      push(joint.id, joint.restPosition, joint.restRotation, part?.scale)
    }
    for (const group of spec.groups ?? []) {
      if (seen.has(group.id)) continue
      push(group.id, group.position, group.rotation, group.scale)
    }
    for (const part of spec.parts) {
      if (seen.has(part.id)) continue
      push(part.id, part.position, part.rotation, part.scale)
    }
    return poses
  }

  public applyRestPose(): void {
    this.plantedFootAnchor = null
    if (this.restJoints.length) {
      this.applySkeletalPose(this.restJoints)
      return
    }
    const skeleton = this.lastSpec?.skeleton
    if (!skeleton) return
    const joints: JointPose[] = skeleton.joints.map((joint) => {
      const euler = new THREE.Euler(joint.restRotation[0], joint.restRotation[1], joint.restRotation[2], 'XYZ')
      const quat = new THREE.Quaternion().setFromEuler(euler)
      return {
        id: joint.id,
        quaternion: [quat.x, quat.y, quat.z, quat.w],
        position: [...joint.restPosition] as [number, number, number],
      }
    })
    this.applySkeletalPose(joints)
  }

  private applyKey(key: AnimKey, root: THREE.Object3D = this.modelRoot): void {
    if (key.joints?.length) this.applySkeletalPose(key.joints, root)
    if (key.meshes.length) this.applyAnimPose(key.meshes, root)
  }

  private applyInterpolated(time: number): void {
    if (!this.animKeys.length) return
    if (this.animKeys.length === 1 || time <= this.animKeys[0].time) {
      this.applyKey(this.animKeys[0]!)
      return
    }
    const last = this.animKeys[this.animKeys.length - 1]!
    if (time >= last.time) {
      this.applyKey(last)
      return
    }
    let index = 0
    while (index < this.animKeys.length - 1 && this.animKeys[index + 1]!.time < time) index += 1
    const a = this.animKeys[index]!
    const b = this.animKeys[index + 1]!
    const u = (time - a.time) / Math.max(1e-6, b.time - a.time)
    if (a.joints?.length && b.joints?.length) this.applySkeletalPose(lerpJoints(a.joints, b.joints, u))
    else if (u < 1 && a.joints?.length) this.applySkeletalPose(a.joints)
    else if (b.joints?.length) this.applySkeletalPose(b.joints)
    if (a.meshes.length && b.meshes.length) {
      const other = new Map(b.meshes.map((mesh) => [mesh.partId, mesh]))
      const lerped = a.meshes.map((mesh) => {
        const match = other.get(mesh.partId)
        return match ? lerpPose(mesh, match, u) : mesh
      })
      if (a.joints?.length && b.joints?.length) this.applyAnimVertices(lerped)
      else this.applyAnimPose(lerped)
    }
  }

  private applyAnimPose(meshes: AnimPoseMesh[], root: THREE.Object3D = this.modelRoot): void {
    const byId = new Map(meshes.map((mesh) => [mesh.partId, mesh]))
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.userData.partId) return
      const pose = byId.get(String(child.userData.partId))
      if (!pose) return
      const handle = partHandle(child)
      handle.position.set(pose.position[0], pose.position[1], pose.position[2])
      handle.quaternion.set(pose.quaternion[0], pose.quaternion[1], pose.quaternion[2], pose.quaternion[3])
      handle.scale.set(pose.scale[0], pose.scale[1], pose.scale[2])
      const attr = child.geometry.getAttribute('position')
      if (!attr || attr.count * attr.itemSize !== pose.positions.length) return
      this.ensureUniqueGeometry(child)
      const live = child.geometry.getAttribute('position')
      ;(live.array as Float32Array).set(pose.positions)
      live.needsUpdate = true
      child.geometry.computeVertexNormals()
      child.geometry.computeBoundingBox()
      child.geometry.computeBoundingSphere()
    })
    if (root === this.modelRoot && this.tool === 'points') this.refreshNodeOverlay()
  }

  private applyAnimVertices(meshes: AnimPoseMesh[], root: THREE.Object3D = this.modelRoot): void {
    const byId = new Map(meshes.map((mesh) => [mesh.partId, mesh]))
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.userData.partId) return
      const pose = byId.get(String(child.userData.partId))
      if (!pose) return
      const attr = child.geometry.getAttribute('position')
      if (!attr || attr.count * attr.itemSize !== pose.positions.length) return
      this.ensureUniqueGeometry(child)
      const live = child.geometry.getAttribute('position')
      ;(live.array as Float32Array).set(pose.positions)
      live.needsUpdate = true
      child.geometry.computeVertexNormals()
    })
  }

  public resetFootAnchor(): void {
    this.plantedFootAnchor = null
  }

  public applySkeletalPose(
    joints: JointPose[],
    root: THREE.Object3D = this.modelRoot,
    opts?: SkeletalPoseOptions,
  ): JointPose[] {
    const byId = new Map(joints.map((joint) => [joint.id, joint]))
    root.traverse((child) => {
      if (!child.userData.partPivot && !child.userData.isGroup) return
      const id = child.userData.partId ? String(child.userData.partId) : ''
      const pose = byId.get(id)
      if (!pose) return
      child.quaternion.set(pose.quaternion[0], pose.quaternion[1], pose.quaternion[2], pose.quaternion[3])
      this.clampHandleRotation(child)
      if (pose.position) child.position.set(pose.position[0], pose.position[1], pose.position[2])
      if (pose.scale) child.scale.set(pose.scale[0], pose.scale[1], pose.scale[2])
    })
    if (root === this.modelRoot) this.pinSkeletonChain()
    root.updateMatrixWorld(true)

    const groundMode = opts?.groundFeet
    if (!groundMode) return joints

    const hipsHandle = root === this.modelRoot ? this.skeletonRootHandle() : null
    const { delta, nextAnchor } = computeFootGroundDelta(
      root,
      groundMode,
      root === this.modelRoot ? this.plantedFootAnchor : null,
      opts?.antiSkate ?? groundMode === 'plant',
    )
    if (root === this.modelRoot) this.plantedFootAnchor = nextAnchor

    const shiftTarget = hipsHandle ?? root
    if (delta.lengthSq() > 1e-10) {
      this.applyWorldTranslation(shiftTarget, delta)
      root.updateMatrixWorld(true)
    }

    if (!hipsHandle) return joints
    const hipsId = String(hipsHandle.userData.partId ?? 'hips')
    const hipsPos: [number, number, number] = [
      hipsHandle.position.x,
      hipsHandle.position.y,
      hipsHandle.position.z,
    ]
    let foundHips = false
    const updated = joints.map((joint) => {
      if (joint.id !== hipsId) return joint
      foundHips = true
      return { ...joint, position: hipsPos }
    })
    if (!foundHips) {
      updated.push({
        id: hipsId,
        quaternion: [
          hipsHandle.quaternion.x,
          hipsHandle.quaternion.y,
          hipsHandle.quaternion.z,
          hipsHandle.quaternion.w,
        ],
        position: hipsPos,
      })
    }
    return updated
  }

  public hasSkeleton(): boolean {
    return sceneHasHumanoid(this.modelRoot)
  }

  public skeletonRest(): { joints: JointPose[]; spec: ModelSpec | null } {
    return { joints: this.restJoints, spec: this.lastSpec }
  }

  public snapshotRest(): void {
    const live = this.captureLivePose()
    this.restJoints = live.length ? live : this.restFromSpec(this.lastSpec)
  }

  public adoptSpec(spec: ModelSpec): void {
    this.lastSpec = bindSkeleton(spec)
  }

  public setJointLimits(id: string, limits: JointLimits): void {
    const spec = this.lastSpec
    const skeleton = spec?.skeleton
    if (!spec || !skeleton) return
    this.lastSpec = {
      ...spec,
      skeleton: {
        ...skeleton,
        joints: skeleton.joints.map((joint) => (joint.id === id ? { ...joint, limits } : joint)),
      },
    }
  }

  public previewJointLimit(id: string, axis: 'x' | 'y' | 'z', degrees: number): void {
    const handle = this.findHandle(id)
    const joint = this.lastSpec?.skeleton?.joints.find((entry) => entry.id === id)
    if (!handle || !joint) return
    if (!this.limitPreview || this.limitPreview.id !== id) {
      this.endJointLimitPreview()
      this.limitPreview = { id, quat: handle.quaternion.clone() }
    }
    handle.quaternion.copy(quatFromRestAxis(joint.restRotation, axis, degrees))
    this.pinSkeletonChain()
    handle.updateMatrixWorld(true)
  }

  public endJointLimitPreview(): void {
    if (!this.limitPreview) return
    const handle = this.findHandle(this.limitPreview.id)
    if (handle) {
      handle.quaternion.copy(this.limitPreview.quat)
      this.pinSkeletonChain()
      handle.updateMatrixWorld(true)
    }
    this.limitPreview = null
  }

  public appendSkeletalFrame(joints: JointPose[], time?: number): ClipInfo {
    this.mocapRecording = true
    this.animPlaying = false
    const at = time ?? (this.animKeys.length ? this.lastAnimTime() + 0.05 : 0)
    this.animSeq += 1
    const id = `frame-${this.animSeq}`
    this.animKeys.push({ id, time: at, meshes: [], joints })
    this.animKeys.sort((a, b) => a.time - b.time)
    this.animSelected = id
    this.animPlayhead = at
    this.applySkeletalPose(joints)
    return this.emitClip()
  }

  public replaceSkeletalClip(frames: { time: number; joints: JointPose[] }[]): ClipInfo {
    this.animPlaying = false
    this.mocapRecording = false
    this.animKeys = frames.map((frame, index) => ({
      id: `frame-${index + 1}`,
      time: frame.time,
      meshes: [] as AnimPoseMesh[],
      joints: frame.joints,
    }))
    this.animSeq = this.animKeys.length
    this.animSelected = this.animKeys[0]?.id ?? null
    this.animPlayhead = this.animKeys[0]?.time ?? 0
    if (this.animKeys[0]) this.applyKey(this.animKeys[0])
    return this.emitClip()
  }

  private buildAnimatedExport(): THREE.Group {
    const bind = this.animKeys[0]
    if (!bind) throw new Error('Add at least two frames before exporting an animation')
    const clone = deepCloneGroup(this.modelRoot)
    this.applyKey(bind, clone)
    clone.updateMatrixWorld(true)
    const times = this.animKeys.map((key) => key.time)
    const tracks: THREE.KeyframeTrack[] = []
    const pivots: THREE.Object3D[] = []
    const meshes: THREE.Mesh[] = []
    clone.traverse((child) => {
      if (child.userData.partPivot && child.userData.partId) {
        child.name = String(child.userData.partId)
        pivots.push(child)
      }
      if (child instanceof THREE.Mesh && child.userData.partId) {
        const partId = String(child.userData.partId)
        child.name = `${partId}__mesh`
        meshes.push(child)
      }
    })
    const later = this.animKeys.slice(1)
    for (const mesh of meshes) {
      const partId = String(mesh.userData.partId)
      const rest = bind.meshes.find((item) => item.partId === partId)
      if (!rest) continue
      const morphs: THREE.BufferAttribute[] = []
      for (const key of later) {
        const pose = key.meshes.find((item) => item.partId === partId)
        if (!pose || pose.positions.length !== rest.positions.length) continue
        let changed = false
        const delta = new Float32Array(rest.positions.length)
        for (let i = 0; i < delta.length; i++) {
          delta[i] = pose.positions[i] - rest.positions[i]
          if (Math.abs(delta[i]) > 1e-6) changed = true
        }
        if (changed) morphs.push(new THREE.Float32BufferAttribute(delta, 3))
      }
      if (!morphs.length) continue
      mesh.geometry = mesh.geometry.clone()
      mesh.geometry.morphAttributes.position = morphs
      mesh.morphTargetInfluences = morphs.map(() => 0)
      for (let i = 0; i < morphs.length; i++) {
        const values = this.animKeys.map((_, keyIndex) => (keyIndex === i + 1 ? 1 : 0))
        tracks.push(
          new THREE.NumberKeyframeTrack(`${mesh.name}.morphTargetInfluences[${i}]`, times.slice(), values),
        )
      }
    }
    const samples = this.animKeys.map((key) => {
      this.applyKey(key, clone)
      clone.updateMatrixWorld(true)
      const byId = new Map<string, { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }>()
      for (const pivot of pivots) {
        const id = String(pivot.userData.partId)
        byId.set(id, {
          p: pivot.position.clone(),
          q: pivot.quaternion.clone(),
          s: pivot.scale.clone(),
        })
      }
      return byId
    })
    for (const pivot of pivots) {
      const partId = String(pivot.userData.partId)
      const pos: number[] = []
      const quat: number[] = []
      const scale: number[] = []
      for (const sample of samples) {
        const pose = sample.get(partId)
        if (!pose) continue
        pos.push(pose.p.x, pose.p.y, pose.p.z)
        quat.push(pose.q.x, pose.q.y, pose.q.z, pose.q.w)
        scale.push(pose.s.x, pose.s.y, pose.s.z)
      }
      if (pos.length / 3 !== times.length) continue
      tracks.push(new THREE.VectorKeyframeTrack(`${partId}.position`, times.slice(), pos))
      tracks.push(new THREE.QuaternionKeyframeTrack(`${partId}.quaternion`, times.slice(), quat))
      tracks.push(new THREE.VectorKeyframeTrack(`${partId}.scale`, times.slice(), scale))
    }
    const duration = times[times.length - 1] || 1
    clone.userData.clips = [new THREE.AnimationClip('meshbench', duration, tracks)]
    return clone
  }

  private findPart(id: string | null): THREE.Mesh | null {
    if (!id) return null
    let found: THREE.Mesh | null = null
    this.modelRoot.traverse((child) => {
      if (found || !(child instanceof THREE.Mesh)) return
      if (child.userData.partId === id) found = child
    })
    return found
  }

  private findHandle(id: string | null): THREE.Object3D | null {
    if (!id) return null
    let found: THREE.Object3D | null = null
    this.modelRoot.traverse((child) => {
      if (found || child.userData.partId !== id) return
      if (child.userData.isGroup || child.userData.partPivot) found = child
      else if (child instanceof THREE.Mesh) found = partHandle(child)
    })
    return found
  }

  private bones(): SkeletonBone[] {
    return this.lastSpec?.skeleton?.bones ?? []
  }

  private links(): SkeletonLink[] {
    return this.lastSpec?.skeleton?.links ?? []
  }

  private boneById(id: string | null): SkeletonBone | undefined {
    if (!id) return undefined
    return this.bones().find((bone) => bone.id === id)
  }

  private boneInfo(): BoneEditorInfo {
    const bones = this.bones()
    return {
      bones,
      links: this.links(),
      selectedBoneId: this.selectedBoneId,
      assigned: assignedRoles(bones),
    }
  }

  private emitBones(): void {
    this.onBonesChange?.(this.boneInfo())
  }

  private commitBoneState(bones: SkeletonBone[], links: SkeletonLink[], selected?: string | null): void {
    if (selected !== undefined) this.selectedBoneId = selected
    const spec = this.lastSpec ?? this.captureSpec()
    if (!spec) return
    this.lastSpec = applyBoneRig({
      ...spec,
      skeleton: {
        joints: spec.skeleton?.joints ?? [],
        bones,
        links,
      },
    })
    this.syncBoneRolesToScene()
    this.rebuildBoneOverlay()
    this.attachGizmo()
    this.emitBones()
  }

  private syncBoneRolesToScene(): void {
    const roleByPart = new Map(
      this.bones()
        .filter((bone) => bone.role)
        .map((bone) => [bone.partId, bone.role!]),
    )
    this.modelRoot.traverse((child) => {
      if (!child.userData.partId) return
      const role = roleByPart.get(String(child.userData.partId))
      if (role) child.userData.role = role
    })
  }

  private attachBoneGizmo(): void {
    if (
      !this.selectedBoneId ||
      (this.tool !== 'translate' && this.tool !== 'rotate' && this.tool !== 'scale')
    ) {
      this.transform.enabled = false
      this.transform.detach()
      return
    }
    this.placeBoneAnchor()
    this.transform.enabled = true
    this.transform.setSize(this.tool === 'rotate' ? 1.55 : 1.35)
    this.transform.setSpace('world')
    if (this.tool === 'rotate') this.transform.setMode('rotate')
    else if (this.tool === 'scale') this.transform.setMode('scale')
    else this.transform.setMode('translate')
    this.transform.attach(this.boneAnchor)
    this.setGizmoOverlay(true)
  }

  private setGizmoOverlay(on: boolean): void {
    this.transform.getHelper().traverse((child) => {
      const mat = (child as THREE.Mesh).material
      if (mat instanceof THREE.Material) {
        mat.depthTest = !on
        child.renderOrder = on ? 40 : 0
      }
    })
  }

  private placeBoneAnchor(): void {
    const bone = this.boneById(this.selectedBoneId)
    const handle = bone ? this.findHandle(bone.partId) : null
    if (!bone || !handle) {
      this.transform.detach()
      return
    }
    handle.updateMatrixWorld(true)
    this.boneTmpA.set(bone.head[0], bone.head[1], bone.head[2])
    handle.localToWorld(this.boneTmpA)
    this.boneTmpB.set(bone.tail[0], bone.tail[1], bone.tail[2])
    handle.localToWorld(this.boneTmpB)
    this.boneAnchor.position.copy(this.boneTmpA).add(this.boneTmpB).multiplyScalar(0.5)
    this.tmp.subVectors(this.boneTmpA, this.boneTmpB)
    if (this.tmp.lengthSq() > 1e-10) {
      this.boneAnchor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.tmp.normalize())
    }
    this.boneAnchor.scale.set(1, 1, 1)
  }

  private applyBoneAnchor(): void {
    const bone = this.boneById(this.selectedBoneId)
    const handle = bone ? this.findHandle(bone.partId) : null
    const mesh = bone ? this.findPart(bone.partId) : null
    if (!bone || !handle || !mesh) return
    this.boneAnchor.updateMatrixWorld(true)
    this.boneAnchor.getWorldPosition(this.world)
    this.boneAnchor.getWorldQuaternion(this.boneQuat)
    this.tmp.set(0, 1, 0).applyQuaternion(this.boneQuat)
    let half = Math.max(0.01, this.boneDragLength / 2)
    if (this.tool === 'scale') {
      half = Math.max(0.01, (this.boneDragLength * Math.abs(this.boneAnchor.scale.y)) / 2)
    }
    this.boneTmpA.copy(this.world).addScaledVector(this.tmp, half)
    this.boneTmpB.copy(this.world).addScaledVector(this.tmp, -half)
    const headLocal = handle.worldToLocal(this.boneTmpA.clone())
    const tailLocal = handle.worldToLocal(this.boneTmpB.clone())
    const clipped = clipBoneToMesh(mesh, handle, headLocal, tailLocal)
    if (!clipped) return
    const bones = this.bones().map((entry) =>
      entry.id === bone.id ? { ...entry, head: clipped.head, tail: clipped.tail } : entry,
    )
    const skel = this.lastSpec?.skeleton ?? { joints: [] }
    if (this.lastSpec) {
      this.lastSpec = {
        ...this.lastSpec,
        skeleton: { ...skel, bones, links: skel.links ?? this.links() },
      }
    }
    this.syncBoneOverlay()
  }

  private selectedBoneWorldLength(): number {
    const bone = this.boneById(this.selectedBoneId)
    if (!bone) return 0.1
    const handle = this.findHandle(bone.partId)
    if (!handle) return Math.max(0.04, boneLength(bone))
    handle.updateMatrixWorld(true)
    this.boneTmpA.set(bone.head[0], bone.head[1], bone.head[2])
    handle.localToWorld(this.boneTmpA)
    this.boneTmpB.set(bone.tail[0], bone.tail[1], bone.tail[2])
    handle.localToWorld(this.boneTmpB)
    return Math.max(0.04, this.boneTmpA.distanceTo(this.boneTmpB))
  }

  private hitBone(): string | null {
    if (!this.skeletonEdit || !this.boneRoot.visible) return null
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hits = this.raycaster.intersectObject(this.boneRoot, true)
    const id = hits[0]?.object.userData.boneId
    return typeof id === 'string' ? id : null
  }

  private boneMaterial(color: number): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      depthWrite: false,
    })
  }

  private makeBoneVisual(id: string): {
    group: THREE.Group
    shaft: THREE.Mesh
    head: THREE.Mesh
    tail: THREE.Mesh
  } {
    const shaft = new THREE.Mesh(this.boneShaftGeo, this.boneMaterial(0x7ad7ff))
    const head = new THREE.Mesh(this.boneJointGeo, this.boneMaterial(0x7ad7ff))
    const tail = new THREE.Mesh(this.boneJointGeo, this.boneMaterial(0x7ad7ff))
    shaft.userData.boneId = id
    head.userData.boneId = id
    tail.userData.boneId = id
    shaft.renderOrder = 20
    head.renderOrder = 21
    tail.renderOrder = 21
    const group = new THREE.Group()
    group.name = id
    group.userData.boneId = id
    group.add(shaft, head, tail)
    return { group, shaft, head, tail }
  }

  private rebuildBoneOverlay(): void {
    const bones = this.bones()
    const keep = new Set(bones.map((bone) => bone.id))
    for (const [id, vis] of [...this.boneVisuals]) {
      if (keep.has(id)) continue
      this.disposeBoneVisual(vis)
      this.boneRoot.remove(vis.group)
      this.boneVisuals.delete(id)
    }
    for (const bone of bones) {
      let vis = this.boneVisuals.get(bone.id)
      if (!vis) {
        vis = this.makeBoneVisual(bone.id)
        this.boneVisuals.set(bone.id, vis)
        this.boneRoot.add(vis.group)
      }
      const selected = bone.id === this.selectedBoneId
      this.tintBone(vis, selected ? 0x5cff9a : bone.role ? 0x7ad7ff : 0xffe066)
    }
    const links = this.links()
    const keepLinks = new Set(links.map((link) => link.id))
    for (const [id, mesh] of [...this.linkVisuals]) {
      if (keepLinks.has(id)) continue
      this.boneRoot.remove(mesh)
      mesh.geometry = this.boneJointGeo
      ;(mesh.material as THREE.Material).dispose()
      this.linkVisuals.delete(id)
    }
    for (const link of links) {
      let mesh = this.linkVisuals.get(link.id)
      if (!mesh) {
        mesh = new THREE.Mesh(this.boneJointGeo, this.boneMaterial(0xffb454))
        mesh.userData.linkId = link.id
        mesh.renderOrder = 22
        mesh.raycast = () => undefined
        this.linkVisuals.set(link.id, mesh)
        this.boneRoot.add(mesh)
      }
    }
    this.syncBoneOverlay()
  }

  private tintBone(
    vis: { shaft: THREE.Mesh; head: THREE.Mesh; tail: THREE.Mesh },
    color: number,
  ): void {
    for (const mesh of [vis.shaft, vis.head, vis.tail]) {
      const mat = mesh.material
      if (mat instanceof THREE.MeshBasicMaterial) mat.color.setHex(color)
    }
  }

  private disposeBoneVisual(vis: { group: THREE.Group; shaft: THREE.Mesh; head: THREE.Mesh; tail: THREE.Mesh }): void {
    for (const mesh of [vis.shaft, vis.head, vis.tail]) {
      const mat = mesh.material
      if (mat instanceof THREE.Material) mat.dispose()
    }
  }

  private syncBoneOverlay(): void {
    if (!this.skeletonEdit) {
      this.boneRoot.visible = false
      return
    }
    this.boneRoot.visible = true
    for (const bone of this.bones()) {
      const vis = this.boneVisuals.get(bone.id)
      const handle = this.findHandle(bone.partId)
      if (!vis || !handle) {
        if (vis) vis.group.visible = false
        continue
      }
      vis.group.visible = true
      handle.updateMatrixWorld(true)
      this.boneTmpA.set(bone.head[0], bone.head[1], bone.head[2])
      handle.localToWorld(this.boneTmpA)
      this.boneTmpB.set(bone.tail[0], bone.tail[1], bone.tail[2])
      handle.localToWorld(this.boneTmpB)
      const radius = Math.max(0.028, this.boneTmpA.distanceTo(this.boneTmpB) * 0.1)
      if (vis.shaft.parent !== this.boneRoot) this.boneRoot.add(vis.shaft)
      if (vis.head.parent !== this.boneRoot) this.boneRoot.add(vis.head)
      if (vis.tail.parent !== this.boneRoot) this.boneRoot.add(vis.tail)
      placeBoneVisual(vis.shaft, this.boneTmpA, this.boneTmpB, radius)
      vis.head.position.copy(this.boneTmpA)
      vis.head.scale.setScalar(radius * 1.7)
      vis.tail.position.copy(this.boneTmpB)
      vis.tail.scale.setScalar(radius * 1.25)
    }
    for (const link of this.links()) {
      const mesh = this.linkVisuals.get(link.id)
      const parent = this.boneById(link.parent)
      const child = this.boneById(link.child)
      const parentHandle = parent ? this.findHandle(parent.partId) : null
      const childHandle = child ? this.findHandle(child.partId) : null
      if (!mesh || !parent || !child || !parentHandle || !childHandle) {
        if (mesh) mesh.visible = false
        continue
      }
      mesh.visible = true
      const joint = this.closestBoneJoint(parent, parentHandle, child, childHandle)
      mesh.position.copy(joint)
      mesh.scale.setScalar(0.028)
    }
  }

  private closestBoneJoint(
    parent: SkeletonBone,
    parentHandle: THREE.Object3D,
    child: SkeletonBone,
    childHandle: THREE.Object3D,
  ): THREE.Vector3 {
    const ends = [
      this.worldBoneEnd(parentHandle, parent.head),
      this.worldBoneEnd(parentHandle, parent.tail),
    ]
    const others = [
      this.worldBoneEnd(childHandle, child.head),
      this.worldBoneEnd(childHandle, child.tail),
    ]
    let bestA = ends[0]
    let bestB = others[0]
    let best = Infinity
    for (const a of ends) {
      for (const b of others) {
        const d = a.distanceToSquared(b)
        if (d < best) {
          best = d
          bestA = a
          bestB = b
        }
      }
    }
    return bestA.clone().add(bestB).multiplyScalar(0.5)
  }

  private worldBoneEnd(handle: THREE.Object3D, local: [number, number, number]): THREE.Vector3 {
    return handle.localToWorld(new THREE.Vector3(local[0], local[1], local[2]))
  }

  private clearBoneOverlay(): void {
    for (const vis of this.boneVisuals.values()) {
      this.disposeBoneVisual(vis)
      this.boneRoot.remove(vis.group)
      this.boneRoot.remove(vis.shaft)
      this.boneRoot.remove(vis.head)
      this.boneRoot.remove(vis.tail)
    }
    this.boneVisuals.clear()
    for (const mesh of this.linkVisuals.values()) {
      this.boneRoot.remove(mesh)
      ;(mesh.material as THREE.Material).dispose()
    }
    this.linkVisuals.clear()
  }

  private isAncestor(ancestor: THREE.Object3D, node: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = node.parent
    while (cur) {
      if (cur === ancestor) return true
      cur = cur.parent
    }
    return false
  }

  private sharedParent(nodes: THREE.Object3D[]): THREE.Object3D | null {
    if (!nodes.length) return null
    const first = nodes[0]!.parent
    if (!first) return null
    return nodes.every((node) => node.parent === first) ? first : this.modelRoot
  }

  private reparentKeepWorld(object: THREE.Object3D, parent: THREE.Object3D): void {
    parent.updateMatrixWorld(true)
    object.updateMatrixWorld(true)
    const world = object.matrixWorld.clone()
    parent.add(object)
    const local = parent.matrixWorld.clone().invert().multiply(world)
    local.decompose(object.position, object.quaternion, object.scale)
  }

  private parentGroupId(object: THREE.Object3D): string | undefined {
    let cur: THREE.Object3D | null = object.parent
    while (cur && cur !== this.modelRoot) {
      if (cur.userData.isGroup && cur.userData.partId) return String(cur.userData.partId)
      cur = cur.parent
    }
    return undefined
  }

  private tagParts(): void {
    let index = 0
    this.modelRoot.traverse((child) => {
      if (child.userData.isGroup) {
        if (!child.userData.partId) child.userData.partId = child.name || `group-${index}`
        if (!child.name) child.name = String(child.userData.partId)
        index += 1
        return
      }
      if (!(child instanceof THREE.Mesh)) return
      if (!child.userData.partId) {
        child.userData.partId = child.name || `part-${index}`
      }
      if (!child.name) child.name = String(child.userData.partId)
      if (!child.userData.shape) child.userData.shape = guessShape(child)
      index += 1
    })
  }

  private listParts(): SceneNodeInfo[] {
    const nodes: SceneNodeInfo[] = []
    this.modelRoot.traverse((child) => {
      if (!child.userData.partId || child.userData.mirrorOf) return
      if (child.userData.isGroup) {
        const ancestor = child.parent
        nodes.push({
          id: String(child.userData.partId),
          label: child.name || String(child.userData.partId),
          kind: 'group',
          parent:
            ancestor && ancestor !== this.modelRoot && ancestor.userData.partId
              ? String(ancestor.userData.partId)
              : undefined,
        })
        return
      }
      if (!(child instanceof THREE.Mesh)) return
      if (child.parent?.userData.partPivot && child.parent.userData.partId === child.userData.partId) {
        const handle = child.parent
        const ancestor = handle.parent
        nodes.push({
          id: String(child.userData.partId),
          label: child.name || String(child.userData.partId),
          kind: 'part',
          parent:
            ancestor && ancestor !== this.modelRoot && ancestor.userData.partId
              ? String(ancestor.userData.partId)
              : undefined,
        })
        return
      }
      if (child.parent?.userData.partPivot) return
      const ancestor = child.parent
      nodes.push({
        id: String(child.userData.partId),
        label: child.name || String(child.userData.partId),
        kind: 'part',
        parent:
          ancestor && ancestor !== this.modelRoot && ancestor.userData.partId
            ? String(ancestor.userData.partId)
            : undefined,
      })
    })
    return nodes
  }

  private attachGizmo(): void {
    if (this.ragdollOn) {
      this.transform.enabled = false
      this.transform.detach()
      return
    }
    if (this.tool === 'cut') {
      this.transform.enabled = false
      this.transform.detach()
      return
    }
    if (this.tool === 'points') {
      this.attachNodeGizmo()
      return
    }
    if (this.skeletonEdit) {
      this.attachBoneGizmo()
      return
    }
    this.setGizmoOverlay(false)
    if (this.tool !== 'translate' && this.tool !== 'rotate' && this.tool !== 'scale') {
      this.transform.enabled = false
      this.transform.detach()
      return
    }
    this.transform.enabled = true
    this.transform.setSize(this.tool === 'rotate' ? 1.8 : 1.65)
    const handle = this.findHandle(this.selectedId)
    if (!handle) {
      this.transform.detach()
      return
    }
    this.pinSkeletonChain()
    if (this.tool === 'rotate') this.transform.setMode('rotate')
    else if (this.tool === 'scale') this.transform.setMode('scale')
    else this.transform.setMode('translate')
    if (this.tool === 'translate' && this.skeletonChildLocked(handle)) {
      const root = this.skeletonRootHandle()
      if (root) {
        this.placeMoveAnchor(handle)
        this.transform.attach(this.moveAnchor)
        return
      }
    }
    if (this.tool === 'scale' && handle.userData.partPivot) {
      const mesh = this.findPart(this.selectedId)
      this.transform.attach(mesh ?? handle)
      return
    }
    this.transform.attach(handle)
  }

  private attachNodeGizmo(): void {
    if (this.tool !== 'points' || !this.nodeSel) {
      this.transform.enabled = false
      this.transform.detach()
      return
    }
    this.nodeAnchor.position.copy(this.nodeSel.world)
    this.nodeAnchor.rotation.set(0, 0, 0)
    this.nodeAnchor.scale.set(1, 1, 1)
    this.transform.setMode('translate')
    this.transform.setSpace('world')
    this.transform.setSize(1.15)
    this.transform.enabled = true
    this.transform.attach(this.nodeAnchor)
  }

  private onGizmoChange(): void {
    if (this.transform.object === this.boneAnchor) {
      this.applyBoneAnchor()
      return
    }
    if (this.transform.object === this.moveAnchor) {
      this.applyMoveAnchor()
      return
    }
    this.pinSkeletonChain()
    if (!this.limitPreview) this.clampAttachedJoint()
    if (this.transform.object) this.syncAllMirrorsUnder(this.transform.object)
    if (this.tool !== 'points' || !this.nodeSel) return
    this.nodeAnchor.updateMatrixWorld(true)
    this.nodeAnchor.getWorldPosition(this.world)
    this.moveNode(this.world.clone())
  }

  private placeMoveAnchor(handle: THREE.Object3D): void {
    handle.updateMatrixWorld(true)
    handle.getWorldPosition(this.moveAnchor.position)
    this.moveAnchor.rotation.set(0, 0, 0)
    this.moveAnchor.scale.set(1, 1, 1)
  }

  private applyMoveAnchor(): void {
    const root = this.skeletonRootHandle()
    const handle = this.findHandle(this.selectedId)
    if (!root || !handle) return
    this.moveAnchor.updateMatrixWorld(true)
    this.moveAnchor.getWorldPosition(this.world)
    handle.updateMatrixWorld(true)
    handle.getWorldPosition(this.tmp)
    this.local.subVectors(this.world, this.tmp)
    this.applyWorldTranslation(root, this.local)
    this.pinSkeletonChain()
  }

  private skeletonRootHandle(): THREE.Object3D | null {
    const skeleton = this.lastSpec?.skeleton
    const rootId = skeleton?.joints.find((joint) => !joint.parent)?.id ?? 'hips'
    return this.findHandle(rootId) ?? this.findHandle('hips')
  }

  private clampAttachedJoint(): void {
    const object = this.transform.object
    if (!object) return
    this.clampHandleRotation(object)
  }

  private clampHandleRotation(handle: THREE.Object3D): void {
    if (this.limitPreview) return
    const id = String(handle.userData.partId ?? '')
    const joint = this.lastSpec?.skeleton?.joints.find((entry) => entry.id === id)
    if (!joint) return
    clampJointQuaternion(handle.quaternion, joint.restRotation, jointLimitsOf(joint), handle.quaternion)
  }

  private skeletonChildLocked(handle: THREE.Object3D): boolean {
    if (!isHumanoidRole(handle.userData.role) || handle.userData.role === 'hips') return false
    const id = String(handle.userData.partId ?? '')
    return Boolean(this.lastSpec?.skeleton?.joints.some((joint) => joint.id === id && joint.parent))
  }

  /** Keep limb joints on their bind offsets so Move cannot pull the rig apart. */
  private pinSkeletonChain(): void {
    if (this.ragdollOn) return
    const skeleton = this.lastSpec?.skeleton
    if (!skeleton) return
    for (const joint of skeleton.joints) {
      if (!joint.parent) continue
      const handle = this.findHandle(joint.id)
      if (!handle) continue
      handle.position.set(joint.restPosition[0], joint.restPosition[1], joint.restPosition[2])
    }
  }

  private setPointer(ev: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect()
    this.pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1
  }

  private hitModel(): THREE.Intersection | undefined {
    this.raycaster.setFromCamera(this.pointer, this.camera)
    return this.raycaster.intersectObject(this.modelRoot, true)[0]
  }

  private isGizmoTool(): boolean {
    if (this.skeletonEdit && this.selectedBoneId) {
      return this.tool === 'translate' || this.tool === 'rotate' || this.tool === 'scale'
    }
    return (
      this.tool === 'translate' ||
      this.tool === 'rotate' ||
      this.tool === 'scale' ||
      (this.tool === 'points' && !!this.nodeSel)
    )
  }

  private hitVisibleGizmo(): boolean {
    if (!this.isGizmoTool() || !this.transform.object) return false
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const gizmo = this.transformGizmo()
    if (gizmo) {
      const mode = this.transform.mode
      const picker = gizmo.picker[mode]
      if (picker && this.raycaster.intersectObject(picker, true).length) return true
      const visual = gizmo.gizmo[mode]
      if (visual && this.raycaster.intersectObject(visual, true).length) return true
      return false
    }
    const hits: THREE.Intersection[] = []
    this.intersectHandles(this.transform.getHelper(), hits)
    return hits.length > 0
  }

  private transformGizmo(): TransformControlsGizmo | null {
    const fromField = (this.transform as TransformControls & { _gizmo?: TransformControlsGizmo })._gizmo
    if (fromField) return fromField
    const found = this.transform.getHelper().children.find((child) => child.type === 'TransformControlsGizmo')
    return found instanceof TransformControlsGizmo ? found : null
  }

  private thickenRotateGizmo(): void {
    const gizmo = this.transformGizmo()
    if (!gizmo) return
    const tube = 0.022
    const pickTube = 0.14
    const visual: Record<string, THREE.BufferGeometry> = {
      XYZE: this.bakedRotateRing(0.5, tube, 1, [0, Math.PI / 2, 0], true),
      X: this.bakedRotateRing(0.5, tube, 0.5, null, true),
      Y: this.bakedRotateRing(0.5, tube, 0.5, [0, 0, -Math.PI / 2], true),
      Z: this.bakedRotateRing(0.5, tube, 0.5, [0, Math.PI / 2, 0], true),
      E: this.bakedRotateRing(0.75, tube, 1, [0, Math.PI / 2, 0], true),
    }
    const pickers: Record<string, THREE.BufferGeometry> = {
      X: this.bakedRotateRing(0.5, pickTube, 1, [0, -Math.PI / 2, -Math.PI / 2], false),
      Y: this.bakedRotateRing(0.5, pickTube, 1, [Math.PI / 2, 0, 0], false),
      Z: this.bakedRotateRing(0.5, pickTube, 1, [0, 0, -Math.PI / 2], false),
      E: this.bakedRotateRing(0.75, pickTube, 1, null, false),
    }
    this.replaceGizmoGeometry(gizmo.gizmo.rotate, visual)
    this.replaceGizmoGeometry(gizmo.picker.rotate, pickers)
  }

  private bakedRotateRing(
    radius: number,
    tube: number,
    arc: number,
    rotation: [number, number, number] | null,
    tilt: boolean,
  ): THREE.BufferGeometry {
    const geo = new THREE.TorusGeometry(radius, tube, 12, 64, arc * Math.PI * 2)
    if (tilt) {
      geo.rotateY(Math.PI / 2)
      geo.rotateX(Math.PI / 2)
    }
    if (rotation) {
      const euler = new THREE.Euler(rotation[0], rotation[1], rotation[2])
      geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(euler))
    }
    return geo
  }

  private replaceGizmoGeometry(root: THREE.Object3D | undefined, byName: Record<string, THREE.BufferGeometry>): void {
    if (!root) return
    for (const child of root.children) {
      if (!(child instanceof THREE.Mesh)) continue
      const next = byName[child.name]
      if (!next) continue
      child.geometry.dispose()
      child.geometry = next
    }
  }

  private intersectHandles(object: THREE.Object3D, hits: THREE.Intersection[]): void {
    if (!object.visible) return
    if (object.type === 'TransformControlsPlane') return
    if ((object as { tag?: string }).tag === 'helper') return
    const material = (object as THREE.Mesh).material
    if (material instanceof THREE.Material && !material.visible) return
    object.raycast(this.raycaster, hits)
    for (const child of object.children) this.intersectHandles(child, hits)
  }

  private isSculptTool(): boolean {
    return this.tool === 'inflate' || this.tool === 'smooth'
  }

  private onContextMenu = (ev: Event): void => {
    ev.preventDefault()
  }

  private onPointerDown = (ev: PointerEvent): void => {
    this.emptyPointer = null
    this.setPointer(ev)

    if (this.tool === 'cut' && ev.button === 2) {
      ev.preventDefault()
      ev.stopPropagation()
      this.orbit.enabled = true
      this.undoCutNode()
      return
    }

    if (this.tool === 'points' && ev.button === 2) {
      ev.preventDefault()
      ev.stopPropagation()
      this.orbit.enabled = true
      const hit = this.hitModel()
      if (!hit || !(hit.object instanceof THREE.Mesh) || hit.faceIndex == null) return
      this.checkpoint()
      const created = this.insertNodeOnSurface(hit)
      if (!created) return
      this.nodeSel = created
      this.nodeHover = created
      const partId = hit.object.userData.partId as string | undefined
      if (partId) {
        this.onSelectPart(partId)
        this.selectedId = partId
      }
      this.attachNodeGizmo()
      this.refreshNodeOverlay()
      this.focusSelection()
      return
    }

    if (this.hitVisibleGizmo()) {
      this.orbit.enabled = false
      this.transform.enabled = true
      return
    }

    if (this.skeletonEdit && this.tool !== 'cut' && this.tool !== 'points' && !this.isSculptTool()) {
      const boneId = this.hitBone()
      if (boneId) {
        ev.stopPropagation()
        this.selectBone(boneId)
        if (this.tool === 'orbit') {
          this.tool = 'translate'
          this.transform.setMode('translate')
        }
        this.orbit.enabled = false
        this.attachGizmo()
        return
      }
      const boneHit = this.hitModel()
      const bonePartId = (boneHit?.object.userData.mirrorOf ?? boneHit?.object.userData.partId) as string | undefined
      if (boneHit && bonePartId) {
        ev.stopPropagation()
        this.onSelectPart(bonePartId, { additive: ev.shiftKey })
        this.selectedId = bonePartId
        const bone = this.bones().find((entry) => entry.partId === bonePartId)
        this.selectedBoneId = bone?.id ?? null
        if (this.tool === 'orbit' && bone) {
          this.tool = 'translate'
          this.transform.setMode('translate')
        }
        this.rebuildBoneOverlay()
        this.attachGizmo()
        this.emitBones()
        this.orbit.enabled = false
        return
      }
      this.orbit.enabled = true
      if (ev.button === 0) this.emptyPointer = { x: ev.clientX, y: ev.clientY }
      return
    }

    if (this.tool === 'cut') {
      if (ev.button !== 0) {
        this.orbit.enabled = true
        return
      }
      this.updateNodeOverlayView(true)
      const pick = this.pickCutVertex()
      if (pick) {
        ev.preventDefault()
        ev.stopPropagation()
        this.addCutNode(pick)
      }
      this.orbit.enabled = true
      return
    }

    const hit = this.hitModel()
    const partId = (hit?.object.userData.mirrorOf ?? hit?.object.userData.partId) as string | undefined

    if (this.ragdollOn) {
      if (ev.button !== 0) {
        this.orbit.enabled = true
        return
      }
      if (hit && partId && this.ragdoll.canGrab(partId) && this.ragdoll.grab(partId, hit.point, this.camera)) {
        ev.preventDefault()
        ev.stopPropagation()
        try {
          this.renderer.domElement.setPointerCapture(ev.pointerId)
        } catch {
          /* untrusted events cannot capture */
        }
        this.orbit.enabled = false
        return
      }
      if (hit && partId) {
        ev.stopPropagation()
        this.orbit.enabled = true
        this.onSelectPart(partId, { additive: ev.shiftKey })
        this.selectedId = partId
        this.syncRagdoll()
        return
      }
      this.orbit.enabled = true
      if (ev.button === 0) this.emptyPointer = { x: ev.clientX, y: ev.clientY }
      return
    }

    if (this.tool === 'points') {
      const pick = this.pickNode(hit)
      if (pick) {
        ev.preventDefault()
        ev.stopPropagation()
        this.ensureUniqueGeometry(pick.mesh)
        this.nodeSel = this.pickNode(hit) ?? pick
        this.nodeHover = this.nodeSel
        if (partId) {
          this.onSelectPart(partId)
          this.selectedId = partId
        }
        this.orbit.enabled = true
        this.attachNodeGizmo()
        this.syncNodeMarker()
        this.focusSelection()
        return
      }
      this.orbit.enabled = true
      if (ev.button === 0) this.emptyPointer = { x: ev.clientX, y: ev.clientY }
      return
    }

    if (this.isSculptTool() && hit && hit.object instanceof THREE.Mesh) {
      if (partId) this.onSelectPart(partId)
      ev.preventDefault()
      ev.stopPropagation()
      this.checkpoint()
      this.renderer.domElement.setPointerCapture(ev.pointerId)
      this.sculpting = true
      this.sculptTarget = hit.object
      this.orbit.enabled = false
      this.placeBrush(hit.point)
      this.sculpt(hit)
      return
    }

    if (this.followLive) {
      this.orbit.enabled = true
      return
    }

    if (hit && partId) {
      ev.stopPropagation()
      this.orbit.enabled = false
      if (this.tool === 'orbit') {
        this.tool = 'translate'
        this.transform.setMode('translate')
      }
      if (this.isGizmoTool()) this.transform.enabled = true
      const groupId = ev.detail >= 2 ? this.parentGroupId(hit.object) : undefined
      const pick = groupId && !ev.shiftKey ? groupId : partId
      this.onSelectPart(pick, { additive: ev.shiftKey })
      this.selectedId = pick
      this.attachGizmo()
      return
    }

    if (this.isGizmoTool()) {
      this.transform.enabled = false
      this.transform.axis = null
    }
    this.orbit.enabled = true
    if (ev.button === 0) this.emptyPointer = { x: ev.clientX, y: ev.clientY }
  }

  private onPointerMove = (ev: PointerEvent): void => {
    if (this.ragdollOn && this.ragdoll.grabbing) {
      this.setPointer(ev)
      this.ragdoll.drag(this.pointer, this.camera)
      return
    }
    if (this.tool === 'points' || this.tool === 'cut') {
      this.setPointer(ev)
      if (this.transform.dragging) return
      this.nodeHover = this.tool === 'cut' ? this.pickCutVertex() : this.pickNode()
      this.syncNodeMarker()
      return
    }
    if (!this.isSculptTool()) {
      this.brushCursor.visible = false
      return
    }
    this.setPointer(ev)
    const hit = this.hitModel()
    if (!hit) {
      if (!this.sculpting) this.brushCursor.visible = false
      return
    }
    this.placeBrush(hit.point)
    if (this.sculpting && this.sculptTarget) this.sculpt(hit)
  }

  private onPointerUp = (ev?: PointerEvent): void => {
    const wasGrabbing = this.ragdoll.grabbing
    if (this.ragdoll.grabbing) this.ragdoll.release()
    const wasSculpting = this.sculpting
    this.sculpting = false
    this.sculptTarget = null
    this.orbit.enabled = true
    if (this.isGizmoTool() && !this.ragdollOn) this.transform.enabled = true
    if (
      ev &&
      ev.button === 0 &&
      this.emptyPointer &&
      !wasGrabbing &&
      !wasSculpting &&
      Math.hypot(ev.clientX - this.emptyPointer.x, ev.clientY - this.emptyPointer.y) < 6
    ) {
      this.clearPointerSelection()
    }
    this.emptyPointer = null
  }

  private clearPointerSelection(): void {
    if (!this.selectedId && !this.selectedBoneId && !this.nodeSel) return
    this.nodeSel = null
    this.selectedBoneId = null
    this.selectedId = null
    this.onSelectPart(null)
    this.attachGizmo()
    if (this.skeletonEdit) {
      this.rebuildBoneOverlay()
      this.emitBones()
    }
    if (this.tool === 'points' || this.tool === 'cut') this.refreshNodeOverlay()
    this.focusSelection()
  }

  private placeBrush(point: THREE.Vector3): void {
    this.brushCursor.visible = true
    this.brushCursor.position.copy(point)
    this.brushCursor.scale.setScalar(this.brushRadius)
  }

  private ensureUniqueGeometry(mesh: THREE.Mesh): void {
    const geo = mesh.geometry
    if (!geo.userData.unique) {
      mesh.geometry = geo.clone()
      mesh.geometry.userData.unique = true
    }
  }

  private insertNodeOnSurface(hit: THREE.Intersection): VertPick | null {
    if (!(hit.object instanceof THREE.Mesh) || hit.faceIndex == null) return null
    const mesh = hit.object
    this.ensureUniqueGeometry(mesh)
    const geo = mesh.geometry
    const pos = geo.getAttribute('position')
    if (!pos) return null
    mesh.updateMatrixWorld(true)
    this.inv.copy(mesh.matrixWorld).invert()
    this.local.copy(hit.point).applyMatrix4(this.inv)
    if (!geo.index) {
      const identity = new Uint32Array(pos.count)
      for (let i = 0; i < pos.count; i++) identity[i] = i
      geo.setIndex(new THREE.BufferAttribute(identity, 1))
    }
    const index = geo.index
    if (!index) return null
    const base = hit.faceIndex * 3
    if (base + 2 >= index.count) return null
    const ia = index.getX(base)
    const ib = index.getX(base + 1)
    const ic = index.getX(base + 2)
    const a = new THREE.Vector3().fromBufferAttribute(pos, ia)
    const b = new THREE.Vector3().fromBufferAttribute(pos, ib)
    const c = new THREE.Vector3().fromBufferAttribute(pos, ic)
    const bary = triangleBarycentric(this.local, a, b, c)
    const newIndex = appendInterpolatedVertex(geo, ia, ib, ic, bary)
    splitIndexedTriangle(geo, base, ia, ib, ic, newIndex)
    geo.computeVertexNormals()
    geo.computeBoundingBox()
    geo.computeBoundingSphere()
    geo.userData.unique = true
    return { mesh, indices: [newIndex], world: hit.point.clone() }
  }

  private pickNode(_hit?: THREE.Intersection): VertPick | null {
    return this.pickOverlayNode()
  }

  private pickCutVertex(): VertPick | null {
    const hit = this.hitModel()
    if (hit && hit.object instanceof THREE.Mesh) {
      const snapped = this.vertPickFromHit(hit)
      if (snapped) return snapped
    }
    return this.pickOverlayNode()
  }

  private vertPickFromHit(hit: THREE.Intersection): VertPick | null {
    const mesh = hit.object as THREE.Mesh
    const pos = mesh.geometry.getAttribute('position')
    if (!pos) return null
    const face = hit.face
    const index = mesh.geometry.getIndex()
    const ids: number[] = []
    if (face) {
      ids.push(face.a, face.b, face.c)
    } else if (hit.faceIndex != null) {
      const base = hit.faceIndex * 3
      if (index) {
        if (base + 2 < index.count) ids.push(index.getX(base), index.getX(base + 1), index.getX(base + 2))
      } else if (base + 2 < pos.count) ids.push(base, base + 1, base + 2)
    }
    if (!ids.length) return this.vertPickFromIndex(mesh, Math.min(pos.count - 1, 0))
    mesh.updateMatrixWorld(true)
    let best = ids[0]
    let bestD = Infinity
    for (const id of ids) {
      this.tmp.fromBufferAttribute(pos, id).applyMatrix4(mesh.matrixWorld)
      const d = this.tmp.distanceToSquared(hit.point)
      if (d < bestD) {
        bestD = d
        best = id
      }
    }
    return this.vertPickFromIndex(mesh, best)
  }

  private pickOverlayNode(): VertPick | null {
    const count = this.nodeCloud.geometry.drawRange.count
    if (!this.nodeCloud.visible || count <= 0 || !Number.isFinite(count)) return null
    const pos = this.nodeCloud.geometry.getAttribute('position')
    if (!pos) return null
    const maxNdc = 0.06
    let best = -1
    let bestScore = maxNdc * maxNdc
    for (let i = 0; i < count; i++) {
      this.tmp.fromBufferAttribute(pos, i)
      this.world.copy(this.tmp).project(this.camera)
      if (this.world.z < -1 || this.world.z > 1) continue
      const dx = this.world.x - this.pointer.x
      const dy = this.world.y - this.pointer.y
      const score = dx * dx + dy * dy
      if (score < bestScore) {
        bestScore = score
        best = i
      }
    }
    if (best < 0) return null
    this.tmp.fromBufferAttribute(pos, best)
    if (this.nodeOccluded(this.tmp)) return null
    const mesh = this.nodeShadeMesh[best]
    const index = this.nodeShadeIndex[best]
    if (!mesh || index == null) return null
    return this.vertPickFromIndex(mesh, index)
  }

  private vertPickFromIndex(mesh: THREE.Mesh, index: number): VertPick | null {
    const pos = mesh.geometry.getAttribute('position')
    if (!pos) return null
    this.tmp.fromBufferAttribute(pos, index)
    const indices: number[] = [index]
    if (pos.count <= 40_000) {
      for (let i = 0; i < pos.count; i++) {
        if (i === index) continue
        if (
          Math.abs(pos.getX(i) - this.tmp.x) < 1e-5 &&
          Math.abs(pos.getY(i) - this.tmp.y) < 1e-5 &&
          Math.abs(pos.getZ(i) - this.tmp.z) < 1e-5
        ) {
          indices.push(i)
        }
      }
    }
    mesh.updateMatrixWorld(true)
    this.world.copy(this.tmp).applyMatrix4(mesh.matrixWorld)
    return { mesh, indices, world: this.world.clone() }
  }

  private moveNode(world: THREE.Vector3): void {
    const pick = this.nodeSel
    if (!pick) return
    this.ensureUniqueGeometry(pick.mesh)
    const mesh = pick.mesh
    const pos = mesh.geometry.getAttribute('position')
    if (!pos) return
    mesh.updateMatrixWorld(true)
    this.inv.copy(mesh.matrixWorld).invert()
    this.local.copy(world).applyMatrix4(this.inv)
    for (const i of pick.indices) pos.setXYZ(i, this.local.x, this.local.y, this.local.z)
    pos.needsUpdate = true
    mesh.geometry.computeBoundingBox()
    mesh.geometry.computeBoundingSphere()
    pick.world.copy(world)
    if (!this.transform.dragging) this.nodeAnchor.position.copy(world)
    this.syncNodeMarker()
  }

  private refreshNodeOverlay(): void {
    this.nodeCamKey = ''
    if (this.tool !== 'points' && this.tool !== 'cut') {
      this.nodeCloud.visible = false
      this.nodePool = []
      this.nodeShadeMesh = []
      this.nodeShadeIndex = []
      return
    }
    const meshes: THREE.Mesh[] = []
    this.modelRoot.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      if (this.tool !== 'cut' && this.selectedId && child.userData.partId !== this.selectedId) return
      meshes.push(child)
    })
    let total = 0
    for (const mesh of meshes) {
      const pos = mesh.geometry.getAttribute('position')
      if (pos) total += pos.count
    }
    const step = Math.max(1, Math.ceil(total / NODE_POOL_MAX))
    const pool: typeof this.nodePool = []
    const seen = new Map<number, number>()
    const nmat = new THREE.Matrix3()
    const take = (mesh: THREE.Mesh, i: number, nor: THREE.BufferAttribute | null): boolean => {
      const pos = mesh.geometry.getAttribute('position')
      if (!pos) return true
      this.tmp.fromBufferAttribute(pos, i)
      this.world.copy(this.tmp).applyMatrix4(mesh.matrixWorld)
      const key =
        ((Math.round(this.world.x * 250) * 73856093) ^
          (Math.round(this.world.y * 250) * 19349663) ^
          (Math.round(this.world.z * 250) * 83492791)) >>>
        0
      if (nor) {
        this.nrm.fromBufferAttribute(nor, i)
        this.nrm.applyMatrix3(nmat).normalize()
      } else {
        this.nrm.set(0, 1, 0)
      }
      const existing = seen.get(key)
      if (existing != null) {
        if (pool[existing].nrms.length < 6) {
          pool[existing].nrms.push(this.nrm.x, this.nrm.y, this.nrm.z)
        }
        return true
      }
      if (pool.length >= NODE_POOL_MAX) return false
      seen.set(key, pool.length)
      pool.push({
        wx: this.world.x,
        wy: this.world.y,
        wz: this.world.z,
        nrms: [this.nrm.x, this.nrm.y, this.nrm.z],
        mesh,
        index: i,
      })
      return true
    }
    outer: for (const mesh of meshes) {
      const pos = mesh.geometry.getAttribute('position')
      if (!pos) continue
      if (!mesh.geometry.getAttribute('normal')) mesh.geometry.computeVertexNormals()
      const nor = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute | null
      mesh.updateMatrixWorld(true)
      nmat.getNormalMatrix(mesh.matrixWorld)
      for (let i = 0; i < pos.count; i += step) {
        if (!take(mesh, i, nor)) break outer
      }
    }
    this.nodePool = pool
    this.nodeCloud.geometry.dispose()
    if (!pool.length) {
      this.nodeShadeMesh = []
      this.nodeShadeIndex = []
      this.nodeCloud.geometry = new THREE.BufferGeometry()
      this.nodeCloud.visible = false
      this.syncNodeMarker()
      return
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(NODE_CLOUD_MAX * 3, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(NODE_CLOUD_MAX * 3, 3))
    geometry.setDrawRange(0, 0)
    this.nodeCloud.geometry = geometry
    this.nodeCloud.visible = true
    this.updateNodeOverlayView(true)
    this.syncNodeMarker()
  }

  private updateNodeOverlayView(force = false): void {
    if ((this.tool !== 'points' && this.tool !== 'cut') || !this.nodePool.length || !this.nodeCloud.visible) return
    const p = this.camera.position
    const q = this.camera.quaternion
    const camKey = `${p.x.toFixed(2)}_${p.y.toFixed(2)}_${p.z.toFixed(2)}_${q.x.toFixed(2)}_${q.y.toFixed(2)}_${q.z.toFixed(2)}_${this.renderer.domElement.clientWidth}`
    if (!force && camKey === this.nodeCamKey) return
    this.nodeCamKey = camKey
    const posAttr = this.nodeCloud.geometry.getAttribute('position')
    const colAttr = this.nodeCloud.geometry.getAttribute('color')
    if (!(posAttr instanceof THREE.BufferAttribute) || !(colAttr instanceof THREE.BufferAttribute)) return
    const w = this.renderer.domElement.clientWidth || 640
    const h = this.renderer.domElement.clientHeight || 480
    const dist = this.camera.position.distanceTo(this.orbit.target)
    const cell = Math.min(14, Math.max(4.2, 4 + dist * 1.6))
    const cellX = Math.max((cell / w) * 2, 1e-4)
    const cellY = Math.max((cell / h) * 2, 1e-4)
    const occupied = new Set<number>()
    const shadeMesh: THREE.Mesh[] = []
    const shadeIndex: number[] = []
    let n = 0
    for (const item of this.nodePool) {
      this.local.set(item.wx, item.wy, item.wz).project(this.camera)
      if (this.local.z < -1 || this.local.z > 1) continue
      if (this.local.x < -1.12 || this.local.x > 1.12 || this.local.y < -1.12 || this.local.y > 1.12) continue
      const occ =
        (Math.floor((this.local.x + 1) / cellX) * 4099) ^ Math.floor((this.local.y + 1) / cellY)
      if (occupied.has(occ)) continue
      this.world.set(
        this.camera.position.x - item.wx,
        this.camera.position.y - item.wy,
        this.camera.position.z - item.wz,
      )
      let facing = false
      for (let k = 0; k < item.nrms.length; k += 3) {
        this.nrm.set(item.nrms[k], item.nrms[k + 1], item.nrms[k + 2])
        if (this.nrm.dot(this.world) > 0) {
          facing = true
          break
        }
      }
      if (!facing) continue
      occupied.add(occ)
      posAttr.setXYZ(n, item.wx, item.wy, item.wz)
      colAttr.setXYZ(n, NODE_FRONT_RGB[0], NODE_FRONT_RGB[1], NODE_FRONT_RGB[2])
      shadeMesh.push(item.mesh)
      shadeIndex.push(item.index)
      n += 1
      if (n >= NODE_CLOUD_MAX) break
    }
    posAttr.needsUpdate = true
    colAttr.needsUpdate = true
    this.nodeCloud.geometry.setDrawRange(0, n)
    this.nodeShadeMesh = shadeMesh
    this.nodeShadeIndex = shadeIndex
  }

  private nodeOccluded(world: THREE.Vector3): boolean {
    this.nrm.copy(world).sub(this.camera.position)
    const dist = this.nrm.length()
    if (dist < 1e-4) return false
    this.nrm.multiplyScalar(1 / dist)
    this.raycaster.set(this.camera.position, this.nrm)
    this.raycaster.far = dist - Math.max(0.018, dist * 0.02)
    const hit = this.raycaster.intersectObject(this.modelRoot, true)[0]
    this.raycaster.far = Infinity
    return Boolean(hit)
  }

  private syncNodeMarker(): void {
    const pick = this.transform.dragging ? this.nodeSel : (this.nodeHover ?? this.nodeSel)
    if ((this.tool !== 'points' && this.tool !== 'cut') || !pick) {
      this.nodeMarker.visible = false
      return
    }
    this.nodeMarker.visible = true
    this.nodeMarker.position.copy(pick.world)
    this.updateNodeMarkerScale()
  }

  private updateNodeMarkerScale(): void {
    if (!this.nodeMarker.visible) return
    const dist = this.camera.position.distanceTo(this.nodeMarker.position)
    this.nodeMarker.scale.setScalar(Math.max(0.018, dist * 0.012))
  }

  private sculpt(hit: THREE.Intersection): void {
    const child = this.sculptTarget
    if (!child) return
    const radius = this.brushRadius
    const strength = this.brushStrength
    const hitPoint = hit.point
    const inflate = this.tool === 'inflate'
    const step = (inflate ? 0.11 : 0.16) * strength
    const geo = child.geometry
    const pos = geo.getAttribute('position')
    if (!pos) return
    if (!geo.userData.unique) {
      child.geometry = geo.clone()
      child.geometry.userData.unique = true
    }
    const work = child.geometry
    const workPos = work.getAttribute('position')
    const nor = work.getAttribute('normal')
    if (!workPos) return
    child.updateMatrixWorld(true)
    this.inv.copy(child.matrixWorld).invert()

    const nearby: { i: number; world: THREE.Vector3; w: number }[] = []
    for (let i = 0; i < workPos.count; i++) {
      this.tmp.fromBufferAttribute(workPos, i)
      this.world.copy(this.tmp).applyMatrix4(child.matrixWorld)
      const dist = this.world.distanceTo(hitPoint)
      if (dist > radius) continue
      const w = (1 - dist / radius) ** 2
      if (inflate) {
        if (nor) this.nrm.fromBufferAttribute(nor, i)
        else this.nrm.set(0, 1, 0)
        this.nrm.transformDirection(child.matrixWorld).normalize()
        this.world.addScaledVector(this.nrm, step * w)
        this.local.copy(this.world).applyMatrix4(this.inv)
        workPos.setXYZ(i, this.local.x, this.local.y, this.local.z)
      } else {
        nearby.push({ i, world: this.world.clone(), w })
      }
    }

    if (!inflate && nearby.length > 1) {
      const centroid = new THREE.Vector3()
      let weight = 0
      for (const item of nearby) {
        centroid.addScaledVector(item.world, item.w)
        weight += item.w
      }
      centroid.multiplyScalar(1 / Math.max(weight, 1e-5))
      for (const item of nearby) {
        item.world.lerp(centroid, step * item.w)
        this.local.copy(item.world).applyMatrix4(this.inv)
        workPos.setXYZ(item.i, this.local.x, this.local.y, this.local.z)
      }
    }

    workPos.needsUpdate = true
    work.computeVertexNormals()
  }

  private refreshKnifeEdges(): void {
    for (const child of [...this.knife.children]) {
      if (!child.userData.knifeEdge) continue
      this.knife.remove(child)
      if (child instanceof THREE.LineSegments) {
        child.geometry.dispose()
        ;(child.material as THREE.Material).dispose()
      }
    }
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(this.knife.geometry),
      new THREE.LineBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.95 }),
    )
    edges.userData.knifeEdge = true
    this.knife.add(edges)
  }
}

function cloneMaterial(mat: THREE.Material | THREE.Material[]): THREE.Material | THREE.Material[] {
  if (Array.isArray(mat)) return mat.map((item) => item.clone())
  return mat.clone()
}

function geodesicOnMesh(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
  const pos = mesh.geometry.getAttribute('position')
  if (!pos || pos.count < 3) return [from.clone(), to.clone()]
  mesh.updateMatrixWorld(true)
  const tmp = new THREE.Vector3()
  const keyToId = new Map<string, number>()
  const points: THREE.Vector3[] = []
  const idOf = (i: number) => {
    tmp.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
    const key = `${tmp.x.toFixed(4)},${tmp.y.toFixed(4)},${tmp.z.toFixed(4)}`
    let id = keyToId.get(key)
    if (id === undefined) {
      id = points.length
      keyToId.set(key, id)
      points.push(tmp.clone())
    }
    return id
  }
  const adj: number[][] = []
  const link = (a: number, b: number) => {
    if (a === b) return
    if (!adj[a]) adj[a] = []
    if (!adj[b]) adj[b] = []
    if (!adj[a].includes(b)) adj[a].push(b)
    if (!adj[b].includes(a)) adj[b].push(a)
  }
  const index = mesh.geometry.getIndex()
  if (index) {
    for (let t = 0; t + 2 < index.count; t += 3) {
      const a = idOf(index.getX(t))
      const b = idOf(index.getX(t + 1))
      const c = idOf(index.getX(t + 2))
      link(a, b)
      link(b, c)
      link(c, a)
    }
  } else {
    for (let t = 0; t + 2 < pos.count; t += 3) {
      const a = idOf(t)
      const b = idOf(t + 1)
      const c = idOf(t + 2)
      link(a, b)
      link(b, c)
      link(c, a)
    }
  }
  if (!points.length) return [from.clone(), to.clone()]
  const nearest = (p: THREE.Vector3) => {
    let best = 0
    let bestD = Infinity
    for (let i = 0; i < points.length; i++) {
      const d = points[i].distanceToSquared(p)
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    return best
  }
  const start = nearest(from)
  const goal = nearest(to)
  if (start === goal) return [from.clone(), to.clone()]
  const n = points.length
  const gScore = new Float64Array(n).fill(Infinity)
  const came = new Int32Array(n).fill(-1)
  const closed = new Uint8Array(n)
  const heap: number[] = []
  const heapF: number[] = []
  const push = (i: number, f: number) => {
    heap.push(i)
    heapF.push(f)
    let k = heap.length - 1
    while (k > 0) {
      const p = (k - 1) >> 1
      if (heapF[p] <= heapF[k]) break
      ;[heap[p], heap[k]] = [heap[k], heap[p]]
      ;[heapF[p], heapF[k]] = [heapF[k], heapF[p]]
      k = p
    }
  }
  const pop = () => {
    const i = heap[0]
    const lastI = heap.pop()
    const lastF = heapF.pop()
    if (!heap.length || lastI == null || lastF == null) return i
    heap[0] = lastI
    heapF[0] = lastF
    let k = 0
    for (;;) {
      const l = k * 2 + 1
      const r = l + 1
      let s = k
      if (l < heap.length && heapF[l] < heapF[s]) s = l
      if (r < heap.length && heapF[r] < heapF[s]) s = r
      if (s === k) break
      ;[heap[k], heap[s]] = [heap[s], heap[k]]
      ;[heapF[k], heapF[s]] = [heapF[s], heapF[k]]
      k = s
    }
    return i
  }
  gScore[start] = 0
  push(start, points[start].distanceTo(points[goal]))
  let steps = 0
  const limit = Math.min(80_000, n * 8)
  while (heap.length && steps < limit) {
    steps += 1
    const current = pop()
    if (closed[current]) continue
    closed[current] = 1
    if (current === goal) break
    const neighbours = adj[current]
    if (!neighbours) continue
    const base = gScore[current]
    for (const next of neighbours) {
      if (closed[next]) continue
      const tentative = base + points[current].distanceTo(points[next])
      if (tentative >= gScore[next]) continue
      came[next] = current
      gScore[next] = tentative
      push(next, tentative + points[next].distanceTo(points[goal]))
    }
  }
  if (came[goal] < 0 && start !== goal) return [from.clone(), to.clone()]
  const chain: THREE.Vector3[] = [to.clone()]
  let cur = goal
  const guard = n + 2
  let hops = 0
  while (cur !== start && hops < guard) {
    hops += 1
    chain.push(points[cur].clone())
    cur = came[cur]
    if (cur < 0) return [from.clone(), to.clone()]
  }
  chain.push(points[start].clone())
  chain.push(from.clone())
  chain.reverse()
  return chain
}

function disposeMesh(mesh: THREE.Mesh): void {
  mesh.geometry.dispose()
}

function labelToId(label: string, fallback: string): string {
  const id = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
  return id || fallback
}

function triangleBarycentric(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): {
  u: number
  v: number
  w: number
} {
  const v0x = b.x - a.x
  const v0y = b.y - a.y
  const v0z = b.z - a.z
  const v1x = c.x - a.x
  const v1y = c.y - a.y
  const v1z = c.z - a.z
  const v2x = p.x - a.x
  const v2y = p.y - a.y
  const v2z = p.z - a.z
  const d00 = v0x * v0x + v0y * v0y + v0z * v0z
  const d01 = v0x * v1x + v0y * v1y + v0z * v1z
  const d11 = v1x * v1x + v1y * v1y + v1z * v1z
  const d20 = v0x * v2x + v0y * v2y + v0z * v2z
  const d21 = v1x * v2x + v1y * v2y + v1z * v2z
  const denom = d00 * d11 - d01 * d01
  if (Math.abs(denom) < 1e-12) return { u: 1 / 3, v: 1 / 3, w: 1 / 3 }
  const v = (d11 * d20 - d01 * d21) / denom
  const w = (d00 * d21 - d01 * d20) / denom
  const u = 1 - v - w
  return { u, v, w }
}

function appendInterpolatedVertex(
  geo: THREE.BufferGeometry,
  ia: number,
  ib: number,
  ic: number,
  bary: { u: number; v: number; w: number },
): number {
  const pos = geo.getAttribute('position')
  const newIndex = pos.count
  for (const name of Object.keys(geo.attributes)) {
    const attr = geo.getAttribute(name)
    if (!(attr instanceof THREE.BufferAttribute)) continue
    const item = attr.itemSize
    const Ctor = attr.array.constructor as new (length: number) => typeof attr.array
    const next = new Ctor(attr.array.length + item)
    next.set(attr.array as ArrayLike<number> as typeof attr.array)
    const offset = attr.array.length
    const integer = name === 'skinIndex' || attr.array instanceof Uint8Array || attr.array instanceof Uint16Array
    for (let k = 0; k < item; k++) {
      const va = attr.getComponent(ia, k)
      const vb = attr.getComponent(ib, k)
      const vc = attr.getComponent(ic, k)
      next[offset + k] = integer ? va : va * bary.u + vb * bary.v + vc * bary.w
    }
    geo.setAttribute(name, new THREE.BufferAttribute(next, item, attr.normalized))
  }
  return newIndex
}

function splitIndexedTriangle(
  geo: THREE.BufferGeometry,
  base: number,
  ia: number,
  ib: number,
  ic: number,
  n: number,
): void {
  const src = geo.index
  if (!src) return
  const extra = 6
  const IndexArray = src.count + extra > 65535 ? Uint32Array : (src.array.constructor as Uint16ArrayConstructor)
  const next = new IndexArray(src.count + extra)
  next.set(src.array.subarray(0, base) as ArrayLike<number> as typeof next, 0)
  next[base] = ia
  next[base + 1] = ib
  next[base + 2] = n
  next[base + 3] = ib
  next[base + 4] = ic
  next[base + 5] = n
  next[base + 6] = ic
  next[base + 7] = ia
  next[base + 8] = n
  next.set(src.array.subarray(base + 3) as ArrayLike<number> as typeof next, base + 9)
  geo.setIndex(new THREE.BufferAttribute(next, 1))
  for (const group of geo.groups) {
    const end = group.start + group.count
    if (end <= base) continue
    if (group.start > base) group.start += extra
    else group.count += extra
  }
}

function isFiniteBox(box: THREE.Box3): boolean {
  return (
    Number.isFinite(box.min.x) &&
    Number.isFinite(box.min.y) &&
    Number.isFinite(box.min.z) &&
    Number.isFinite(box.max.x) &&
    Number.isFinite(box.max.y) &&
    Number.isFinite(box.max.z)
  )
}

function materialsHaveTexture(mat: unknown): boolean {
  const list = Array.isArray(mat) ? mat : mat ? [mat] : []
  return list.some((item) => {
    if (!item || typeof item !== 'object') return false
    const rec = item as Record<string, unknown>
    return Boolean(
      rec.map ||
        rec.normalMap ||
        rec.roughnessMap ||
        rec.metalnessMap ||
        rec.emissiveMap ||
        rec.aoMap ||
        rec.alphaMap ||
        rec.bumpMap ||
        rec.displacementMap,
    )
  })
}

function makePlainMaterials(mat: THREE.Material | THREE.Material[]): THREE.Material | THREE.Material[] {
  if (Array.isArray(mat)) return mat.map((item) => makePlainMaterial(item))
  return makePlainMaterial(mat)
}

function makePlainMaterial(mat: THREE.Material): THREE.MeshStandardMaterial {
  const color =
    'color' in mat && mat.color instanceof THREE.Color ? mat.color.getHex() : 0xc47a4a
  const vertexColors = 'vertexColors' in mat ? Boolean(mat.vertexColors) : false
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.72,
    metalness: 0.05,
    side: THREE.DoubleSide,
    vertexColors,
  })
}

function cloneMatSlot(mat: unknown): unknown {
  if (Array.isArray(mat)) return mat.map((item) => (item instanceof THREE.Material ? item.clone() : item))
  if (mat instanceof THREE.Material) return mat.clone()
  return mat
}

function disposeMats(mat: unknown): void {
  const list = Array.isArray(mat) ? mat : mat ? [mat] : []
  for (const item of list) {
    if (item instanceof THREE.Material) item.dispose()
  }
}

function isExportableMaterial(mat: unknown): mat is THREE.Material {
  if (!(mat instanceof THREE.Material)) return false
  const color = (mat as THREE.MeshStandardMaterial).color
  return !color || typeof color.toArray === 'function'
}

function isExportableMaterialList(mat: unknown): mat is THREE.Material[] {
  return Array.isArray(mat) && mat.length > 0 && mat.every((item) => isExportableMaterial(item))
}

function objectHasVisibleMesh(object: THREE.Object3D): boolean {
  let found = false
  object.traverse((child) => {
    if (found || !(child instanceof THREE.Mesh) || child.userData.skeletonOverlay) return
    const pos = child.geometry?.getAttribute('position')
    if (pos && pos.count > 0) found = true
  })
  return found
}

function guessShape(mesh: THREE.Mesh): PartShape {
  const geo = mesh.geometry
  if (!geo.boundingBox) geo.computeBoundingBox()
  const box = geo.boundingBox
  if (!box) return 'box'
  const size = box.getSize(new THREE.Vector3())
  const max = Math.max(size.x, size.y, size.z, 1e-5)
  const nx = size.x / max
  const ny = size.y / max
  const nz = size.z / max
  if (nx > 0.72 && ny > 0.72 && nz > 0.72) return 'sphere'
  if (ny > 0.72 && nx < 0.55 && nz < 0.55) return 'capsule'
  if (ny > 0.72 && Math.abs(nx - nz) < 0.2) return 'cylinder'
  return 'box'
}

function deepCloneGroup(root: THREE.Group): THREE.Group {
  const clone = root.clone(true)
  clone.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    object.geometry = object.geometry.clone()
    object.userData = { ...object.userData }
    if (object.userData.partGeo) object.userData.partGeo = structuredClone(object.userData.partGeo)
    object.userData.fileMat = cloneMatSlot(object.userData.fileMat)
    object.userData.plainMat = cloneMatSlot(object.userData.plainMat)
    if (Array.isArray(object.material)) {
      object.material = object.material.map((mat) => mat.clone())
    } else if (object.material) {
      object.material = object.material.clone()
    }
  })
  return clone
}

function disposeGroup(group?: THREE.Group): void {
  if (!group) return
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    object.geometry.dispose()
    disposeMats(object.material)
    if (object.userData.fileMat !== object.material) disposeMats(object.userData.fileMat)
    if (object.userData.plainMat !== object.material) disposeMats(object.userData.plainMat)
  })
}
