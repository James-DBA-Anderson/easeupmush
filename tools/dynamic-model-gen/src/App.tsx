import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { mountToolSwitch } from '@easeupmush/shared/tool-switch'
import {
  listRecentModels,
  pinRecentModel,
  saveGlb,
  type RecentModel,
} from './lib/api'
import { assembleKit } from './lib/kit'
import {
  bundleFromDrop,
  bundleFromFiles,
  isSidecar,
  overwriteOriginal,
  sniffModel,
  type ImportSource,
} from './lib/fileSource'
import type { CutLoopInfo } from './lib/cutMesh'
import { outlinerRows } from './lib/outliner'
import type {
  CsgOpKind,
  HumanoidRole,
  JointLimits,
  MirrorAxis,
  ModelPart,
  ModelSpec,
  PartShape,
  SavedPose,
  SceneNodeInfo,
} from './lib/spec'
import {
  ARC_SHAPES,
  EXTRUDE_PRESETS,
  HUMANOID_ROLE_LABELS,
  HUMANOID_ROLES,
  LATHE_PRESETS,
  PART_SHAPE_LABELS,
  PART_SHAPES,
  TUBE_PRESETS,
} from './lib/spec'
import { emptyBoneInfo, type BoneEditorInfo } from './lib/bones'
import {
  Viewport,
  type EditorTool,
  type PartUpdatePatch,
  type RecipeKind,
  type ViewportApi,
} from './viewport/Viewport'
import { emptyClip, type ClipInfo } from './lib/anim'
import {
  CalibCollector,
  drawPosePreview,
  faceDriveFromBlendshapes,
  faceRestPoses,
  handRestPoses,
  listMocapCameras,
  makeCalib,
  MOCAP_SMOOTHING_OPTIONS,
  MocapSmoother,
  modelHeightFromJoints,
  modelShoulderWidthFromJoints,
  POSE_QUALITY_OPTIONS,
  PoseCapture,
  retargetFace,
  retargetHands,
  retargetPose,
  type LandmarkFrame,
  type MocapCalib,
  type MocapCamera,
  type MocapSmoothing,
  type PoseQuality,
} from './lib/mocap'
import {
  bindSkeleton,
  defaultJointLimits,
  hasHumanoidSkeleton,
  jointLimitsOf,
  REQUIRED_HUMANOID_ROLES,
  rigFromSkeleton,
} from './lib/skeleton'
import { hydratePoses, storePoses, upsertPose } from './lib/poses'
import { stripModelExt, suggestedSaveName, toGlbFilename } from './lib/meshbenchFile'
import './App.css'

type LoadedModel = {
  format: 'spec' | 'glb'
  spec?: ModelSpec
  url?: string
  filename: string
}

type StarterKind = 'person' | 'cat' | 'prop'

const STARTERS: { id: StarterKind; label: string; hint: string }[] = [
  { id: 'person', label: 'Person (rigged)', hint: 'Humanoid kit with full skeleton, IK, and mocap support' },
  { id: 'cat', label: 'Cat', hint: 'Stylised quadruped creature starter' },
  { id: 'prop', label: 'Lamp prop', hint: 'Grouped prop starter with base, stem, and shade' },
]

const ASSEMBLIES: { id: RecipeKind; label: string }[] = [
  { id: 'wheel', label: 'Wheel' },
  { id: 'arch', label: 'Arch' },
  { id: 'handle', label: 'Handle' },
  { id: 'eyes', label: 'Eyes' },
  { id: 'ring', label: 'Ring ×6' },
]

type AppSnap = {
  spec: ModelSpec | null
  current: LoadedModel | null
  selectedPartId: string | null
  selectedPartIds: string[]
  importedSource: ImportSource | null
}

const POSE_DELAYS = [3, 5, 10] as const
const JOINT_AXES = [
  { key: 'x' as const, label: 'X' },
  { key: 'y' as const, label: 'Y' },
  { key: 'z' as const, label: 'Z' },
]

function patchAxisLimit(
  limits: JointLimits,
  axis: 'x' | 'y' | 'z',
  side: 'min' | 'max',
  value: number,
): JointLimits {
  const next: JointLimits = {
    x: { ...limits.x },
    y: { ...limits.y },
    z: { ...limits.z },
  }
  next[axis][side] = value
  if (next[axis].min > next[axis].max) {
    if (side === 'min') next[axis].max = next[axis].min
    else next[axis].min = next[axis].max
  }
  return next
}

const TOOLS: { id: EditorTool; label: string }[] = [
  { id: 'orbit', label: 'Orbit' },
  { id: 'translate', label: 'Move' },
  { id: 'rotate', label: 'Rotate' },
  { id: 'scale', label: 'Scale' },
  { id: 'points', label: 'Nodes' },
  { id: 'cut', label: 'Cut' },
  { id: 'inflate', label: 'Inflate' },
  { id: 'smooth', label: 'Smooth' },
]

function App() {
  const [error, setError] = useState<string | null>(null)
  const [current, setCurrent] = useState<LoadedModel | null>(null)
  const [spec, setSpec] = useState<ModelSpec | null>(null)
  const [editing, setEditing] = useState(false)
  const [tool, setTool] = useState<EditorTool>('orbit')
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null)
  const [selectedPartIds, setSelectedPartIds] = useState<string[]>([])
  const [liveParts, setLiveParts] = useState<SceneNodeInfo[]>([])
  const [newAsk, setNewAsk] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [brushRadius, setBrushRadius] = useState(0.32)
  const [brushStrength, setBrushStrength] = useState(0.7)
  const brandRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<ViewportApi | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const importUrlRef = useRef<string | null>(null)
  const [importedSource, setImportedSource] = useState<ImportSource | null>(null)
  const [overwriteAsk, setOverwriteAsk] = useState(false)
  const [saveAsk, setSaveAsk] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [saving, setSaving] = useState(false)
  const [importAsk, setImportAsk] = useState(false)
  const [recentModels, setRecentModels] = useState<RecentModel[]>([])
  const [recentLoading, setRecentLoading] = useState(false)
  const [importingRecent, setImportingRecent] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sceneRev, setSceneRev] = useState(0)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [showTextures, setShowTextures] = useState(false)
  const [canShowTextures, setCanShowTextures] = useState(false)
  const [ragdollOn, setRagdollOn] = useState(false)
  const [ragdollSubParts, setRagdollSubParts] = useState(true)
  const [skeletonOn, setSkeletonOn] = useState(false)
  const [bones, setBones] = useState<BoneEditorInfo>(emptyBoneInfo)
  const [clip, setClip] = useState<ClipInfo>(emptyClip)
  const [animOpen, setAnimOpen] = useState(false)
  const [captureOn, setCaptureOn] = useState(false)
  const [captureMode, setCaptureMode] = useState<'clip' | 'pose'>('clip')
  const [captureBusy, setCaptureBusy] = useState(false)
  const [calibrated, setCalibrated] = useState(false)
  const [recording, setRecording] = useState(false)
  const [poseCountdown, setPoseCountdown] = useState<number | null>(null)
  const [poseTimer, setPoseTimer] = useState<3 | 5 | 10 | null>(null)
  const [poseName, setPoseName] = useState('')
  const [activePoseId, setActivePoseId] = useState<string | null>(null)
  const [mocapHint, setMocapHint] = useState('')
  const [cameras, setCameras] = useState<MocapCamera[]>([])
  const [cameraId, setCameraId] = useState<string>(() => {
    try {
      return localStorage.getItem('meshbench.mocapCameraId') ?? ''
    } catch {
      return ''
    }
  })
  const [poseQuality, setPoseQuality] = useState<PoseQuality>(() => {
    try {
      const saved = localStorage.getItem('meshbench.mocapQuality')
      if (saved === 'lite' || saved === 'full' || saved === 'heavy') return saved
    } catch {
      /* ignore */
    }
    return 'full'
  })
  const [mocapSmoothing, setMocapSmoothing] = useState<MocapSmoothing>(() => {
    try {
      const saved = localStorage.getItem('meshbench.mocapSmoothing')
      if (saved === 'off' || saved === 'light' || saved === 'smooth') return saved
    } catch {
      /* ignore */
    }
    return 'light'
  })
  const [mocapGroundFeet, setMocapGroundFeet] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('meshbench.mocapGroundFeet')
      if (saved === 'false') return false
    } catch {
      /* ignore */
    }
    return true
  })
  const cameraIdRef = useRef(cameraId)
  const poseQualityRef = useRef(poseQuality)
  const mocapSmoothingRef = useRef(mocapSmoothing)
  const mocapGroundFeetRef = useRef(mocapGroundFeet)
  useEffect(() => {
    cameraIdRef.current = cameraId
  }, [cameraId])
  useEffect(() => {
    poseQualityRef.current = poseQuality
  }, [poseQuality])
  useEffect(() => {
    mocapSmoothingRef.current = mocapSmoothing
  }, [mocapSmoothing])
  useEffect(() => {
    mocapGroundFeetRef.current = mocapGroundFeet
  }, [mocapGroundFeet])
  const videoRef = useRef<HTMLVideoElement>(null)
  const poseCanvasRef = useRef<HTMLCanvasElement>(null)
  const captureRef = useRef<PoseCapture | null>(null)
  const smootherRef = useRef(new MocapSmoother())
  const calibCollectorRef = useRef(new CalibCollector(12))
  const calibratingRef = useRef(false)
  const calibDelayUntilRef = useRef(0)
  const calibHintProgressRef = useRef(-1)
  const calibRef = useRef<MocapCalib | null>(null)
  const lastLandmarksRef = useRef<LandmarkFrame | null>(null)
  const captureModeRef = useRef<'clip' | 'pose'>('clip')
  const recordStartedRef = useRef(0)
  const lastRecordMsRef = useRef(0)
  captureModeRef.current = captureMode
  const specRef = useRef(spec)
  const currentRef = useRef(current)
  const selectedRef = useRef(selectedPartId)
  const selectedIdsRef = useRef(selectedPartIds)
  const importedRef = useRef(importedSource)
  const appPast = useRef<AppSnap[]>([])
  const appFuture = useRef<AppSnap[]>([])
  specRef.current = spec
  currentRef.current = current
  selectedRef.current = selectedPartId
  selectedIdsRef.current = selectedPartIds
  importedRef.current = importedSource
  const hasModel = Boolean(current || spec)
  const canCapture = hasHumanoidSkeleton(spec)
  useEffect(() => {
    const el = brandRef.current
    if (!el) return
    return mountToolSwitch(el, 'meshbench')
  }, [])
  useEffect(() => {
    if (!hasModel) {
      setAnimOpen(false)
      setRagdollOn(false)
    }
  }, [hasModel])

  useEffect(() => {
    if (!animOpen && captureOn && captureMode === 'clip') setCaptureOn(false)
  }, [animOpen, captureOn, captureMode])

  const refreshCameras = useCallback(async (preferredId?: string) => {
    try {
      const list = await listMocapCameras()
      setCameras(list)
      const activeId = preferredId || captureRef.current?.activeDeviceId() || ''
      if (activeId && list.some((cam) => cam.deviceId === activeId)) {
        setCameraId(activeId)
      } else if (list.length && !list.some((cam) => cam.deviceId === cameraIdRef.current)) {
        setCameraId(list[0].deviceId)
      }
    } catch {
      /* ignore device enumeration failures */
    }
  }, [])

  useEffect(() => {
    if (!captureOn) return
    const video = videoRef.current
    if (!video) return
    let cancelled = false
    const session = new PoseCapture()
    captureRef.current = session
    smootherRef.current.reset()
    calibCollectorRef.current.reset()
    calibHintProgressRef.current = -1
    calibDelayUntilRef.current = 0
    calibratingRef.current = captureModeRef.current === 'pose'
    viewRef.current?.resetFootAnchor()
    viewRef.current?.setFollowLive(true)
    setCaptureBusy(true)
    setMocapHint('Starting camera…')
    const onDeviceChange = () => {
      if (!cancelled) void refreshCameras()
    }
    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange)
    void session
      .start(
        video,
        cameraIdRef.current || undefined,
        () => {
          if (!cancelled) void refreshCameras(session.activeDeviceId())
        },
        poseQualityRef.current,
      )
      .then(() => {
        if (cancelled) return
        void refreshCameras(session.activeDeviceId())
        const actual = session.activeQuality()
        if (actual !== poseQualityRef.current) {
          setPoseQuality(actual)
        }
        setCaptureBusy(false)
        setMocapHint(
          captureModeRef.current === 'pose'
            ? actual !== poseQualityRef.current
              ? 'Offline fallback to Lite pose model. Stand in frame — body, face, and hands follow you.'
              : 'Stand in frame — body, face, and hands follow you. Drag to orbit; the view keeps that angle as you move.'
            : actual !== poseQualityRef.current
              ? 'Offline fallback to Lite pose model. Show your body in frame, then Calibrate.'
              : 'Show the bits you can — shoulders are enough if hips are off camera — then Calibrate. Face and hands track if they’re in view.',
        )
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setCaptureBusy(false)
        setMocapHint(err instanceof Error ? err.message : 'Camera failed')
        setError(err instanceof Error ? err.message : 'Camera failed')
      })
    return () => {
      cancelled = true
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange)
      setRecording(false)
      setCalibrated(false)
      calibRef.current = null
      calibratingRef.current = false
      calibDelayUntilRef.current = 0
      calibHintProgressRef.current = -1
      calibCollectorRef.current.reset()
      captureRef.current = null
      viewRef.current?.resetFootAnchor()
      viewRef.current?.setFollowLive(false)
      void session.stop()
      const rest = viewRef.current?.skeletonRest().joints ?? []
      const parts = specRef.current?.parts
      const extras = parts ? [...faceRestPoses(parts), ...handRestPoses(parts)] : []
      if (rest.length || extras.length) viewRef.current?.applySkeletalPose([...rest, ...extras])
    }
  }, [captureOn, captureMode, refreshCameras])

  useEffect(() => {
    if (!captureOn) return
    let frame = 0
    const tick = () => {
      frame = requestAnimationFrame(tick)
      const video = videoRef.current
      const canvas = poseCanvasRef.current
      const session = captureRef.current
      const api = viewRef.current
      if (!video || !session || !api) return
      const rawDetected = session.detect(video, true)
      if (!rawDetected) return
      const detected = smootherRef.current.apply(rawDetected, mocapSmoothingRef.current)
      lastLandmarksRef.current = detected
      if (canvas) {
        const ctx = canvas.getContext('2d')
        if (ctx) {
          if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
            canvas.width = video.videoWidth || 320
            canvas.height = video.videoHeight || 240
          }
          drawPosePreview(ctx, detected.image, canvas.width, canvas.height, detected.face, detected.hands)
        }
      }
      const rest = api.skeletonRest()
      const skeleton = rest.spec?.skeleton ?? spec?.skeleton
      if (!skeleton) return
      let calib = calibRef.current
      if (!calib && calibratingRef.current) {
        if (performance.now() >= calibDelayUntilRef.current) {
          const collected = calibCollectorRef.current.push(rawDetected, true)
          if (!collected.ready) {
            if (collected.count !== calibHintProgressRef.current) {
              calibHintProgressRef.current = collected.count
              setMocapHint(`Hold neutral pose — calibrating (${collected.count}/${collected.total})…`)
            }
          } else if (collected.avgWorld) {
            const height = modelHeightFromJoints(skeleton.joints)
            const next = makeCalib(
              collected.avgWorld,
              height,
              true,
              modelShoulderWidthFromJoints(skeleton.joints),
              collected.avgFaceQuat,
            )
            if (next) {
              calibRef.current = next
              calib = next
              calibratingRef.current = false
              calibHintProgressRef.current = -1
              viewRef.current?.resetFootAnchor()
              setCalibrated(true)
              setMocapHint(
                captureModeRef.current === 'pose'
                  ? 'Calibrated (12-frame average). Face and hands track too — Capture pose saves this as the default.'
                  : 'Calibrated (12-frame average). Record a clip, or just move to preview.',
              )
            } else {
              calibHintProgressRef.current = -1
              setMocapHint('Could not read a body — show your shoulders or hips.')
            }
          }
        }
      }
      const parts = specRef.current?.parts ?? []
      const facePoses =
        detected.blendshapes && parts.length
          ? retargetFace(faceDriveFromBlendshapes(detected.blendshapes, true), parts)
          : []
      const fingerPoses = parts.length ? retargetHands(detected.hands, parts, true) : []
      if (!calib) {
        const extras = [...facePoses, ...fingerPoses]
        if (extras.length) api.applySkeletalPose(extras)
        return
      }
      const hips = skeleton.joints.find((joint) => joint.role === 'hips')
      if (!hips) return
      const hipsLive = rest.joints.find((joint) => joint.id === hips.id)?.position
      const poses = detected.world.length
        ? retargetPose(
            detected.world,
            skeleton.joints,
            rigFromSkeleton(skeleton),
            calib,
            hipsLive ?? hips.restPosition,
            detected.hands,
            detected.faceQuat,
          )
        : null
      const combined = [...(poses ?? []), ...facePoses, ...fingerPoses]
      if (!combined.length) return
      const pinFeet = mocapGroundFeetRef.current
      const applied = api.applySkeletalPose(combined, {
        groundFeet: pinFeet ? 'plant' : 'clamp',
        antiSkate: pinFeet,
      })
      if (recording) {
        const now = performance.now()
        if (now - lastRecordMsRef.current >= 50) {
          lastRecordMsRef.current = now
          const time = (now - recordStartedRef.current) / 1000
          api.appendSkeletalFrame(applied, time)
        }
      }
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [captureOn, recording, spec])

  useEffect(() => {
    if (!notice && !error) return
    const id = window.setTimeout(() => {
      setNotice(null)
      setError(null)
    }, 5000)
    return () => window.clearTimeout(id)
  }, [notice, error])
  const sculpting = tool === 'inflate' || tool === 'smooth'
  const editingNodes = tool === 'points'
  const cutting = tool === 'cut'
  const [cutLoop, setCutLoop] = useState<CutLoopInfo>({ count: 0, closed: false })
  const [cutPieces, setCutPieces] = useState<{ id: string; label: string }[] | null>(null)
  const selectedNode =
    liveParts.find((p) => p.id === selectedPartId) ??
    spec?.parts.find((p) => p.id === selectedPartId) ??
    spec?.groups?.find((g) => g.id === selectedPartId) ??
    null
  const selectedPart =
    spec?.parts.find((p) => p.id === selectedPartId) ??
    (liveParts.find((p) => p.id === selectedPartId)?.kind === 'part'
      ? liveParts.find((p) => p.id === selectedPartId)
      : null)
  const selectedModelPart = spec?.parts.find((p) => p.id === selectedPartId) ?? null
  const selectedIsGroup =
    liveParts.find((p) => p.id === selectedPartId)?.kind === 'group' ||
    Boolean(spec?.groups?.some((g) => g.id === selectedPartId))
  const csgPair = useMemo<[string, string] | null>(() => {
    if (selectedPartIds.length !== 2) return null
    const [first, second] = selectedPartIds
    const isGroup = (id: string) =>
      liveParts.find((p) => p.id === id)?.kind === 'group' ||
      Boolean(spec?.groups?.some((g) => g.id === id))
    if (isGroup(first) || isGroup(second)) return null
    const aId = selectedPartId === second ? second : first
    const bId = aId === first ? second : first
    return [aId, bId]
  }, [liveParts, selectedPartId, selectedPartIds, spec?.groups])
  const boundSkeleton = useMemo(() => (spec ? bindSkeleton(spec).skeleton : undefined), [spec])
  const selectedBone =
    bones.bones.find((bone) => bone.id === bones.selectedBoneId) ??
    bones.bones.find((bone) => bone.partId === selectedPartId) ??
    null
  const partHasBone = Boolean(selectedPartId && bones.bones.some((bone) => bone.partId === selectedPartId))
  const parentLink = selectedBone ? bones.links.find((link) => link.child === selectedBone.id) : undefined
  const boneName = (boneId: string) => {
    const bone = bones.bones.find((entry) => entry.id === boneId)
    if (!bone) return boneId
    const part =
      liveParts.find((entry) => entry.id === bone.partId) ?? spec?.parts.find((entry) => entry.id === bone.partId)
    const role = bone.role ? HUMANOID_ROLE_LABELS[bone.role] : null
    return role ? `${part?.label ?? bone.partId} · ${role}` : (part?.label ?? bone.partId)
  }
  const selectedJoint = boundSkeleton?.joints.find((joint) => joint.id === selectedPartId) ?? null
  const selectedLimits = selectedJoint ? jointLimitsOf(selectedJoint) : null
  const savedPoses = spec?.poses ?? []
  const outliner = outlinerRows(
    liveParts.length
      ? liveParts
      : [
          ...(spec?.groups ?? []).map((g) => ({
            id: g.id,
            label: g.label,
            kind: 'group' as const,
            parent: g.parent,
          })),
          ...(spec?.parts ?? []).map((p) => ({
            id: p.id,
            label: p.label,
            kind: 'part' as const,
            parent: p.parent,
          })),
        ],
  )
  const selectedColor =
    spec?.parts.find((p) => p.id === selectedPartId)?.color ?? '#c47a4a'

  const onSelectPart = useCallback((id: string | null, opts?: { additive?: boolean }) => {
    viewRef.current?.endJointLimitPreview()
    if (!id) {
      setSelectedPartId(null)
      setSelectedPartIds([])
      return
    }
    setSelectedPartId(id)
    setSelectedPartIds((current) => {
      if (opts?.additive) {
        return current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
      }
      return [id]
    })
    setEditing(true)
    setTool((current) => (current === 'orbit' ? 'translate' : current))
  }, [])

  const onParts = useCallback((parts: SceneNodeInfo[]) => {
    setLiveParts(parts)
  }, [])

  const onGroup = useCallback(() => {
    const ids = selectedIdsRef.current.length ? selectedIdsRef.current : selectedRef.current ? [selectedRef.current] : []
    const grouped = viewRef.current?.groupSelection(ids)
    if (!grouped) {
      setNotice('Select a part, then Group. Shift-click to add more.')
      return
    }
    const next = viewRef.current?.captureSpec(specRef.current)
    if (next) setSpec(next)
    setSelectedPartId(grouped.id)
    setSelectedPartIds([grouped.id])
    setNotice(`Grouped as ${grouped.label}`)
  }, [])

  const onUngroup = useCallback(() => {
    const id = selectedRef.current
    if (!id) return
    if (!viewRef.current?.ungroup(id)) {
      setNotice('Select a group to ungroup')
      return
    }
    const next = viewRef.current?.captureSpec(specRef.current)
    if (next) setSpec(next)
  }, [])

  const updateSelectedPart = useCallback((id: string, patch: PartUpdatePatch) => {
    viewRef.current?.updatePart(id, patch)
    setSpec((prev) => {
      if (!prev) return prev
      const exists = prev.parts.some((p) => p.id === id)
      if (!exists) {
        return viewRef.current?.captureSpec(prev) ?? prev
      }
      return {
        ...prev,
        parts: prev.parts.map((p) => {
          if (p.id !== id) return p
          const { mirror: patchMirror, ...restPatch } = patch
          const next: ModelPart = {
            ...p,
            ...restPatch,
            mirror: patchMirror === null ? undefined : (patchMirror !== undefined ? patchMirror : p.mirror),
          }
          if (next.mirror === undefined) delete next.mirror
          return next
        }),
      }
    })
  }, [])

  const takeAppSnap = useCallback(
    (): AppSnap => ({
      spec: specRef.current ? structuredClone(specRef.current) : null,
      current: currentRef.current,
      selectedPartId: selectedRef.current,
      selectedPartIds: selectedIdsRef.current,
      importedSource: importedRef.current,
    }),
    [],
  )

  const applyAppSnap = useCallback((snap: AppSnap) => {
    setSpec(snap.spec)
    setCurrent(snap.current)
    setSelectedPartId(snap.selectedPartId)
    setSelectedPartIds(snap.selectedPartIds ?? [])
    setImportedSource(snap.importedSource)
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'g' && event.key !== 'G') return
      if (!(event.metaKey || event.ctrlKey)) return
      const target = event.target
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return
      }
      event.preventDefault()
      if (event.shiftKey) onUngroup()
      else onGroup()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onGroup, onUngroup])

  const syncHistoryFlags = useCallback(() => {
    setCanUndo(appPast.current.length > 0)
    setCanRedo(appFuture.current.length > 0)
  }, [])

  const recordAppSnap = useCallback(() => {
    appPast.current = [...appPast.current, takeAppSnap()].slice(-16)
    appFuture.current = []
    syncHistoryFlags()
  }, [syncHistoryFlags, takeAppSnap])

  const commitHistory = useCallback(() => {
    viewRef.current?.pushHistory()
    recordAppSnap()
  }, [recordAppSnap])

  const onCsg = useCallback((op: CsgOpKind) => {
    if (!csgPair) return
    const [aId, bId] = csgPair
    commitHistory()
    try {
      const ok = viewRef.current?.csgParts(aId, bId, op)
      if (!ok) {
        setError('Could not run boolean operation on those parts')
        return
      }
      const next = viewRef.current?.captureSpec(specRef.current)
      if (next) setSpec(next)
      setSelectedPartId(aId)
      setSelectedPartIds([aId])
      setNotice(`Boolean ${op} applied`)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Boolean operation failed')
    }
  }, [commitHistory, csgPair])

  const applyJointLimits = useCallback((id: string, limits: JointLimits) => {
    setSpec((prev) => {
      if (!prev) return prev
      const next = prev.skeleton ? prev : bindSkeleton(prev)
      if (!next.skeleton) return prev
      return {
        ...next,
        skeleton: {
          joints: next.skeleton.joints.map((joint) => (joint.id === id ? { ...joint, limits } : joint)),
        },
      }
    })
    viewRef.current?.setJointLimits(id, limits)
  }, [])

  const writePoses = useCallback((poses: SavedPose[]) => {
    setSpec((prev) => {
      if (!prev) return prev
      storePoses(prev, poses)
      const next = { ...prev, poses }
      viewRef.current?.adoptSpec(next)
      return next
    })
  }, [])

  const onSaveNamedPose = useCallback(() => {
    const api = viewRef.current
    if (!api || !specRef.current) return
    const joints = api.captureLivePose()
    if (!joints.length) {
      setNotice('Nothing to save — pose the model first.')
      return
    }
    commitHistory()
    const { poses, pose } = upsertPose(specRef.current.poses ?? [], poseName, joints)
    writePoses(poses)
    setActivePoseId(pose.id)
    setPoseName('')
    setNotice(`Saved pose ${pose.name}`)
  }, [commitHistory, poseName, writePoses])

  const onLoadNamedPose = useCallback(
    (pose: SavedPose) => {
      const api = viewRef.current
      if (!api) return
      commitHistory()
      api.applySkeletalPose(pose.joints)
      setActivePoseId(pose.id)
      setNotice(`Loaded pose ${pose.name}`)
    },
    [commitHistory],
  )

  const onDeleteNamedPose = useCallback(
    (id: string) => {
      commitHistory()
      const poses = (specRef.current?.poses ?? []).filter((pose) => pose.id !== id)
      writePoses(poses)
      setActivePoseId((current) => (current === id ? null : current))
    },
    [commitHistory, writePoses],
  )

  const onApplyRestPose = useCallback(() => {
    const api = viewRef.current
    if (!api) return
    commitHistory()
    api.applyRestPose()
    const parts = specRef.current?.parts
    if (parts) api.applySkeletalPose([...faceRestPoses(parts), ...handRestPoses(parts)])
    setActivePoseId(null)
    setNotice('Rest pose')
  }, [commitHistory])

  const onUndo = useCallback(() => {
    if (!appPast.current.length || !viewRef.current?.canUndo()) {
      syncHistoryFlags()
      return
    }
    appFuture.current = [...appFuture.current, takeAppSnap()].slice(-16)
    const prev = appPast.current.pop()
    if (!prev) {
      syncHistoryFlags()
      return
    }
    viewRef.current.undo()
    applyAppSnap(prev)
    syncHistoryFlags()
  }, [applyAppSnap, syncHistoryFlags, takeAppSnap])

  const onRedo = useCallback(() => {
    if (!appFuture.current.length || !viewRef.current?.canRedo()) {
      syncHistoryFlags()
      return
    }
    appPast.current = [...appPast.current, takeAppSnap()].slice(-16)
    const next = appFuture.current.pop()
    if (!next) {
      syncHistoryFlags()
      return
    }
    viewRef.current.redo()
    applyAppSnap(next)
    syncHistoryFlags()
  }, [applyAppSnap, syncHistoryFlags, takeAppSnap])

  const onCheckpoint = useCallback(() => {
    recordAppSnap()
  }, [recordAppSnap])

  const onHistoryChange = useCallback((_state: { undo: boolean; redo: boolean }) => {
    // Button enablement follows the app stacks, updated after each App history write.
  }, [])

  const onClipChange = useCallback((next: ClipInfo) => {
    setClip(next)
  }, [])

  const onCutLoopChange = useCallback((next: CutLoopInfo) => {
    setCutLoop(next)
  }, [])

  const onBonesChange = useCallback((info: BoneEditorInfo) => {
    setBones(info)
  }, [])

  const syncSpecFromView = useCallback(() => {
    const next = viewRef.current?.captureSpec(specRef.current)
    if (next) setSpec(next)
  }, [])

  const onReady = useCallback((api: ViewportApi) => {
    viewRef.current = api
  }, [])

  const beginLivePose = useCallback((fromSpec: ModelSpec | null) => {
    if (!hasHumanoidSkeleton(fromSpec)) {
      setError('Pose needs a person kit (hips, split arms and legs)')
      return
    }
    viewRef.current?.snapshotRest()
    setTool('orbit')
    setCaptureMode('pose')
    setAnimOpen(false)
    setCaptureOn(true)
    setError(null)
  }, [])

  const startPoseCountdown = useCallback((seconds: 3 | 5 | 10) => {
    if (!calibRef.current) {
      setMocapHint('Wait until the model is following you, then use a timer.')
      return
    }
    setPoseTimer(seconds)
    setPoseCountdown(seconds)
    setMocapHint(`Get in position — capturing in ${seconds}s.`)
  }, [])

  const onCaptureDefaultPose = useCallback(() => {
    const api = viewRef.current
    if (!api) return
    setPoseCountdown(null)
    setPoseTimer(null)
    if (!calibRef.current) {
      setMocapHint('Wait until the model is following you, then Capture pose.')
      return
    }
    commitHistory()
    const next = api.captureSpec(specRef.current)
    if (!next) {
      setError('Could not read the posed model')
      return
    }
    setSpec(next)
    setCurrent((prev) => (prev ? { ...prev, spec: next } : prev))
    api.adoptSpec(next)
    api.snapshotRest()
    setCaptureOn(false)
    setNotice('Saved as the default pose')
    setMocapHint('')
  }, [commitHistory])

  const onSelectCamera = useCallback(
    (nextId: string) => {
      setCameraId(nextId)
      try {
        localStorage.setItem('meshbench.mocapCameraId', nextId)
      } catch {
        /* ignore storage failures */
      }
      const session = captureRef.current
      const video = videoRef.current
      if (!captureOn || !session || !video) return
      if (recording) setRecording(false)
      calibRef.current = null
      calibCollectorRef.current.reset()
      calibHintProgressRef.current = -1
      calibDelayUntilRef.current = 0
      calibratingRef.current = captureModeRef.current === 'pose'
      viewRef.current?.resetFootAnchor()
      setCalibrated(false)
      setPoseCountdown(null)
      setPoseTimer(null)
      setCaptureBusy(true)
      setMocapHint('Switching camera…')
      void session
        .switchCamera(video, nextId)
        .then(() => {
          if (captureRef.current !== session) return
          const activeId = session.activeDeviceId()
          if (activeId) {
            setCameraId(activeId)
            try {
              localStorage.setItem('meshbench.mocapCameraId', activeId)
            } catch {
              /* ignore storage failures */
            }
          }
          void refreshCameras(activeId || nextId)
          setCaptureBusy(false)
          setMocapHint(
            captureModeRef.current === 'pose'
              ? 'Stand in frame — body, face, and hands follow you.'
              : 'Camera switched. Show your body in frame, then Calibrate.',
          )
        })
        .catch((err: unknown) => {
          if (captureRef.current !== session) return
          setCaptureBusy(false)
          const msg = err instanceof Error ? err.message : 'Could not switch camera'
          setMocapHint(msg)
          setError(msg)
        })
    },
    [captureOn, recording, refreshCameras],
  )

  const onSelectQuality = useCallback(
    (nextQuality: PoseQuality) => {
      setPoseQuality(nextQuality)
      try {
        localStorage.setItem('meshbench.mocapQuality', nextQuality)
      } catch {
        /* ignore */
      }
      const session = captureRef.current
      if (!captureOn || !session) return
      setCaptureBusy(true)
      setMocapHint(`Loading ${nextQuality} pose model…`)
      void session
        .setQuality(nextQuality)
        .then((actual) => {
          if (captureRef.current !== session) return
          if (actual !== nextQuality) setPoseQuality(actual)
          smootherRef.current.reset()
          setCaptureBusy(false)
          setMocapHint(
            actual !== nextQuality
              ? `Could not download ${nextQuality} model — using ${actual}.`
              : `Pose model: ${POSE_QUALITY_OPTIONS.find((q) => q.id === actual)?.label ?? actual}.`,
          )
        })
        .catch((err: unknown) => {
          if (captureRef.current !== session) return
          setCaptureBusy(false)
          const msg = err instanceof Error ? err.message : 'Could not switch pose model'
          setMocapHint(msg)
          setError(msg)
        })
    },
    [captureOn],
  )

  const beginCalibration = useCallback((delayMs = 350) => {
    const api = viewRef.current
    const skeleton = api?.skeletonRest().spec?.skeleton ?? specRef.current?.skeleton
    if (!skeleton) {
      setMocapHint('No rig found on this model.')
      return
    }
    calibCollectorRef.current.reset()
    calibHintProgressRef.current = -1
    calibRef.current = null
    calibratingRef.current = true
    calibDelayUntilRef.current = delayMs > 0 ? performance.now() + delayMs : 0
    api?.resetFootAnchor()
    setCalibrated(false)
    setMocapHint(
      delayMs > 0
        ? 'Lower arms to neutral pose…'
        : 'Hold neutral pose — calibrating (0/12)…',
    )
  }, [])

  const onToggleGroundFeet = useCallback(() => {
    setMocapGroundFeet((prev) => {
      const next = !prev
      try {
        localStorage.setItem('meshbench.mocapGroundFeet', String(next))
      } catch {
        /* ignore */
      }
      viewRef.current?.resetFootAnchor()
      return next
    })
  }, [])

  const onSelectSmoothing = useCallback((nextSmoothing: MocapSmoothing) => {
    setMocapSmoothing(nextSmoothing)
    smootherRef.current.reset()
    try {
      localStorage.setItem('meshbench.mocapSmoothing', nextSmoothing)
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => {
    if (!captureOn) {
      setPoseCountdown(null)
      setPoseTimer(null)
    }
  }, [captureOn])

  useEffect(() => {
    if (poseCountdown == null) return
    if (poseCountdown <= 0) {
      setPoseCountdown(null)
      setPoseTimer(null)
      onCaptureDefaultPose()
      return
    }
    setMocapHint(`Get in position — capturing in ${poseCountdown}s.`)
    const id = window.setTimeout(() => {
      setPoseCountdown((n) => (n == null ? null : n - 1))
    }, 1000)
    return () => window.clearTimeout(id)
  }, [poseCountdown, onCaptureDefaultPose])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (!(event.metaKey || event.ctrlKey)) return
      if (event.key === 'z' && !event.shiftKey) {
        event.preventDefault()
        onUndo()
      } else if (event.key === 'y' || (event.key === 'z' && event.shiftKey)) {
        event.preventDefault()
        onRedo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onRedo, onUndo])

  const onStartTemplate = (starter: StarterKind) => {
    setError(null)
    setNotice(null)
    if (hasModel) commitHistory()
    const raw =
      starter === 'person'
        ? assembleKit(
            {
              description: 'person standing',
              kind: 'character',
              style: 'clay',
              pose: 'standing',
              palette: 'earth',
              density: 'medium',
            },
            1,
          )
        : starter === 'cat'
          ? assembleKit(
              {
                description: 'cat',
                kind: 'creature',
                style: 'clay',
                pose: 'standing',
                palette: 'earth',
                density: 'medium',
              },
              1,
            )
          : assembleKit(
              {
                description: 'lamp',
                kind: 'prop',
                style: 'clay',
                pose: 'idle',
                palette: 'earth',
                density: 'medium',
              },
              1,
            )
    const hydrated = hydratePoses(raw)
    if (importUrlRef.current) {
      URL.revokeObjectURL(importUrlRef.current)
      importUrlRef.current = null
    }
    setImportedSource(null)
    setSelectedPartId(null)
    setSelectedPartIds([])
    setEditing(true)
    setTool('orbit')
    setShowTextures(false)
    setCanShowTextures(false)
    setSpec(hydrated)
    setCurrent({
      format: 'spec',
      spec: hydrated ?? undefined,
      filename: `${Date.now()}-${starter}.json`,
    })
    setNewAsk(false)
    setSceneRev((rev) => rev + 1)
    setNotice(`Started ${STARTERS.find((item) => item.id === starter)?.label ?? starter}`)
  }

  const openSaveAs = () => {
    if (!hasModel) return
    setNotice(null)
    setError(null)
    setSaveName(
      suggestedSaveName({
        specName: spec?.name,
        filename: current?.filename,
      }),
    )
    setSaveAsk(true)
  }

  const onSave = () => {
    if (!hasModel) return
    if (importedSource) {
      setNotice(null)
      setOverwriteAsk(true)
      return
    }
    openSaveAs()
  }

  const onConfirmSave = async () => {
    const api = viewRef.current
    if (!api || !hasModel) return
    const name = saveName.trim()
    if (!name) return
    const filename = toGlbFilename(name)
    try {
      setSaving(true)
      const captured = api.captureSpec(spec ? { ...spec, name } : spec)
      if (captured) {
        const next = {
          ...captured,
          name,
          skeleton: spec?.skeleton ?? captured.skeleton,
        }
        setSpec(next)
        api.adoptSpec(next)
      }
      const blob = await api.exportGlb()
      const saved = await saveGlb(filename, blob)
      pinRecentModel(saved.filename)
      setCurrent((prev) =>
        prev
          ? { ...prev, filename: saved.filename, url: saved.url, spec: captured ?? prev.spec, format: 'glb' }
          : prev,
      )
      setSaveAsk(false)
      setNotice(`Saved ${saved.filename}`)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const onExport = async () => {
    const api = viewRef.current
    if (!api || !hasModel) return
    try {
      if (spec) api.adoptSpec(spec)
      const blob = await api.exportGlb()
      const filename = (current?.filename ?? 'model').replace(/\.(json|glb)$/i, '') + '-edit.glb'
      const saved = await saveGlb(filename, blob)
      pinRecentModel(saved.filename)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = saved.filename
      a.click()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed')
    }
  }

  const onCut = () => {
    const api = viewRef.current
    if (!api || !hasModel) return
    setError(null)
    if (cutLoop.count < 3) {
      setNotice('Click at least three nodes. Cut follows the plane through those nodes.')
      return
    }
    try {
      const result = api.cut()
      const nextSpec = api.captureSpec(spec)
      if (nextSpec) setSpec(nextSpec)
      if (result.split && result.pieces.length) {
        setCutPieces(result.pieces)
        setNotice(`Split into ${result.pieces.length} pieces — name each one`)
      } else {
        setNotice('Cut applied. Nothing fully disconnected from the rest.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cut failed')
    }
  }

  const onConfirmCutLabels = () => {
    if (!cutPieces || cutPieces.some((piece) => !piece.label.trim())) return
    viewRef.current?.setPartLabels(cutPieces)
    const nextSpec = viewRef.current?.captureSpec(spec)
    if (nextSpec) setSpec(nextSpec)
    setCutPieces(null)
    setNotice('Pieces named')
  }

  const onAddShape = (shape: PartShape, replaceModel = false) => {
    const color = replaceModel ? '#c47a4a' : selectedColor || '#c47a4a'
    const label = PART_SHAPE_LABELS[shape]
    setError(null)
    if (!hasModel || replaceModel) {
      if (hasModel) commitHistory()
      const part = {
        id: shape,
        label,
        shape,
        position: [0, 0.55, 0] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        scale: [0.42, 0.42, 0.42] as [number, number, number],
        color,
        roughness: 0.72,
        metalness: 0.05,
      }
      const next: ModelSpec = {
        name: label,
        kind: 'prop',
        style: 'clay',
        density: 'medium',
        parts: [part],
      }
      setImportedSource(null)
      setSpec(next)
      setCurrent({
        format: 'spec',
        spec: next,
        filename: `${Date.now()}-${shape}.json`,
      })
      setSelectedPartId(shape)
      setSelectedPartIds([shape])
      setEditing(true)
      setTool('translate')
      setNewAsk(false)
      setSceneRev((rev) => rev + 1)
      setNotice(`Added ${label}`)
      return
    }
    const added = viewRef.current?.addShape(shape, color)
    const next = viewRef.current?.captureSpec(spec)
    if (next) setSpec(next)
    if (added) {
      setSelectedPartId(added.id)
      setSelectedPartIds([added.id])
    }
    setEditing(true)
    setTool('translate')
    setNotice(`Added ${added?.label ?? label}`)
  }

  const onAddRecipe = (kind: RecipeKind) => {
    const color = selectedColor || '#c47a4a'
    setError(null)
    const added = viewRef.current?.addRecipe(kind, color)
    const next = viewRef.current?.captureSpec(spec)
    if (next) setSpec(next)
    if (added) {
      setSelectedPartId(added.id)
      setSelectedPartIds([added.id])
    }
    setEditing(true)
    setTool('translate')
    setNotice(`Added ${added?.label ?? kind}`)
  }

  const onImport = async (
    bundle: { file: File; extras: File[]; source: ImportSource | null },
    sourceUrl?: string,
  ) => {
    setError(null)
    setNotice(null)
    try {
      const kind = await sniffModel(bundle.file)
      if (!kind) throw new Error('Use a GLB, GLTF, OBJ, or Meshbench JSON file')
      commitHistory()
      setSelectedPartId(null)
      setSelectedPartIds([])
      setEditing(true)
      setImportedSource(bundle.source)
      setNewAsk(false)
      setShowTextures(false)
      const extras = bundle.extras
      const files = [bundle.file, ...extras]
      const loaded = await viewRef.current?.loadFile(files)
      if (importUrlRef.current) {
        URL.revokeObjectURL(importUrlRef.current)
        importUrlRef.current = null
      }
      const hydrated = hydratePoses(loaded?.spec ?? null)
      if (hydrated) viewRef.current?.adoptSpec(hydrated)
      setCurrent({
        format: loaded?.spec ? 'spec' : 'glb',
        spec: hydrated ?? loaded?.spec,
        url: sourceUrl,
        filename: sourceUrl ? bundle.file.name : `${Date.now()}-${bundle.file.name || `model.${kind}`}`,
      })
      setSpec(hydrated)
      setImportAsk(false)
      setCanShowTextures(Boolean(loaded?.hasTextures))
      const missingSidecar =
        kind === 'obj' && !extras.some((file) => isSidecar(file.name) || file.name.toLowerCase().endsWith('.mtl'))
      setNotice(
        missingSidecar
          ? `Loaded ${bundle.file.name} without an MTL/image. Select the .mtl and texture too, then use Textures.`
          : `Loaded ${bundle.file.name}${loaded?.hasTextures ? ' — Textures is available in the toolbar' : ''}`,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed')
    }
  }

  const refreshRecentModels = async () => {
    setRecentLoading(true)
    try {
      setRecentModels(await listRecentModels())
    } catch {
      setRecentModels([])
    } finally {
      setRecentLoading(false)
    }
  }

  const onImportClick = () => {
    if (importAsk) {
      setImportAsk(false)
      return
    }
    closeFloatingMenus()
    setError(null)
    setNotice(null)
    setImportAsk(true)
    void refreshRecentModels()
  }

  const onPickFromDisk = () => {
    setImportAsk(false)
    fileRef.current?.click()
  }

  const onImportRecent = async (item: RecentModel) => {
    try {
      setImportingRecent(item.filename)
      setError(null)
      const res = await fetch(item.url, { cache: 'no-store' })
      if (!res.ok) throw new Error(`Could not open ${item.filename}`)
      const blob = await res.blob()
      const file = new File([blob], item.filename, { type: mimeForKind(item.kind) })
      pinRecentModel(item.filename)
      await onImport({ file, extras: [], source: null }, item.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setImportingRecent(null)
    }
  }

  const onReload = async () => {
    if (!current?.url || reloading) return
    try {
      setReloading(true)
      setError(null)
      const res = await fetch(current.url, { cache: 'no-store' })
      if (!res.ok) throw new Error(`Could not reload ${current.filename}`)
      const blob = await res.blob()
      const ext = current.filename.split('.').pop()?.toLowerCase() ?? 'glb'
      const file = new File([blob], current.filename, { type: mimeForKind(ext) })
      await onImport({ file, extras: [], source: null }, current.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reload failed')
    } finally {
      setReloading(false)
    }
  }

  const onOverwrite = async () => {
    const api = viewRef.current
    if (!api || !importedSource) return
    try {
      const blob = await api.exportAs(importedSource.ext)
      await overwriteOriginal(importedSource, blob)
      setOverwriteAsk(false)
      setNotice(`Overwrote ${importedSource.name}`)
      setError(null)
    } catch (err) {
      setOverwriteAsk(false)
      setError(err instanceof Error ? err.message : 'Overwrite failed')
    }
  }

  const closeFloatingMenus = () => {
    setAnimOpen(false)
    viewRef.current?.pauseAnim()
    setRagdollOn(false)
    setSkeletonOn(false)
    setCaptureOn(false)
    setShowTextures(false)
    setOverwriteAsk(false)
    setSaveAsk(false)
    setImportAsk(false)
    setNewAsk(false)
    setTool('orbit')
  }

  return (
    <div className="app">
      <div className="backdrop" aria-hidden />
      <header className="chrome">
        <div className="brand" ref={brandRef}>
          <span className="brand-mark" aria-hidden />
          <p className="brand-name">Meshbench</p>
        </div>
        <button
          type="button"
          className={`chrome-btn ${newAsk ? 'active' : ''}`}
          onClick={() => {
            if (newAsk) {
              setNewAsk(false)
              return
            }
            closeFloatingMenus()
            setNewAsk(true)
            setError(null)
          }}
        >
          New
        </button>
        <button
          type="button"
          className="chrome-btn"
          disabled={!hasModel}
          title={
            importedSource
              ? `Save over ${importedSource.name}`
              : 'Name the model and save it, with skeleton, into generated/'
          }
          onClick={onSave}
        >
          Save
        </button>
        <button
          type="button"
          className={`chrome-btn ${importAsk ? 'active' : ''}`}
          onClick={onImportClick}
        >
          Import
        </button>
        {current?.url?.startsWith('/generated/') && (
          <button
            type="button"
            className="chrome-btn"
            disabled={reloading}
            title={`Reload ${current.filename} from generated/`}
            onClick={() => void onReload()}
          >
            {reloading ? 'Reloading…' : 'Reload'}
          </button>
        )}
        <button type="button" className="chrome-btn" disabled={!hasModel} onClick={() => void onExport()}>
          Export
        </button>
        <button
          type="button"
          className={`chrome-btn ${animOpen ? 'active' : ''}`}
          disabled={!hasModel}
          onClick={() => {
            setAnimOpen((open) => {
              const next = !open
              if (!next) viewRef.current?.pauseAnim()
              return next
            })
          }}
        >
          Animate
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".glb,.gltf,.obj,.json,.mtl,.bin,.png,.jpg,.jpeg,.webp"
          multiple
          hidden
          onChange={(e) => {
            const list = e.target.files
            if (list?.length) {
              void bundleFromFiles([...list])
                .then((bundle) => onImport(bundle))
                .catch((err: unknown) => {
                  setError(err instanceof Error ? err.message : 'Import failed')
                })
            }
            e.target.value = ''
          }}
        />
      </header>

      <div
        className={`stage${animOpen || captureOn ? ' stage-anim' : ''}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          void bundleFromDrop(e.dataTransfer)
            .then((dropped) => {
              if (dropped) return onImport(dropped)
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Import failed')
            })
        }}
      >
        <Viewport
          sourceKey={current?.filename ?? 'empty'}
          sceneRev={sceneRev}
          spec={spec}
          glbUrl={current?.format === 'glb' ? current.url ?? null : null}
          editing={editing}
          tool={tool}
          selectedPartId={selectedPartId}
          selectedPartIds={selectedPartIds}
          brushRadius={brushRadius}
          brushStrength={brushStrength}
          showTextures={showTextures}
          ragdoll={ragdollOn}
          ragdollSubParts={ragdollSubParts}
          skeleton={skeletonOn}
          onSelectPart={onSelectPart}
          onParts={onParts}
          onCheckpoint={onCheckpoint}
          onHistoryChange={onHistoryChange}
          onClipChange={onClipChange}
          onCutLoopChange={onCutLoopChange}
          onBonesChange={onBonesChange}
          onReady={onReady}
        />

        {!hasModel && (
          <div className="placeholder">
            <span>No model yet</span>
            <p>Start from a template, drop a GLB / OBJ / JSON, or add a shape.</p>
            <div className="part-list">
              {STARTERS.map((starter) => (
                <button key={starter.id} type="button" onClick={() => onStartTemplate(starter.id)}>
                  {starter.label}
                </button>
              ))}
              <button type="button" onClick={onImportClick}>
                Import…
              </button>
            </div>
            <div className="part-list">
              {PART_SHAPES.map((shape) => (
                <button key={shape} type="button" onClick={() => onAddShape(shape)}>
                  {PART_SHAPE_LABELS[shape]}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="tool-dock" role="toolbar" aria-label="Viewport tools">
          {TOOLS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={tool === item.id ? 'active' : ''}
              disabled={!hasModel}
              onClick={() => {
                setEditing(true)
                if (cutting && item.id === 'orbit') return
                setRagdollOn(false)
                setTool(item.id)
              }}
            >
              {item.label}
            </button>
          ))}
          <span className="dock-gap" />
          <button
            type="button"
            className={captureOn && captureMode === 'pose' ? 'active' : ''}
            disabled={!hasModel || !canCapture}
            title={
              canCapture
                ? 'Match the model to your body, then capture that as the default pose'
                : 'Needs a humanoid kit (hips, split arms and legs)'
            }
            onClick={() => {
              if (captureOn && captureMode === 'pose') {
                setCaptureOn(false)
                return
              }
              setSkeletonOn(false)
              beginLivePose(spec)
            }}
          >
            Pose
          </button>
          <button
            type="button"
            className={skeletonOn ? 'active' : ''}
            disabled={!hasModel}
            title="Add bones inside parts, join them, and assign mocap roles"
            onClick={() => {
              setSkeletonOn((on) => {
                const next = !on
                if (next) {
                  setRagdollOn(false)
                  setCaptureOn(false)
                  setEditing(true)
                  setTool('orbit')
                  viewRef.current?.pauseAnim()
                }
                return next
              })
            }}
          >
            Skeleton
          </button>
          <button
            type="button"
            className={ragdollOn ? 'active' : ''}
            disabled={!hasModel}
            title={
              selectedPartId
                ? ragdollSubParts
                  ? 'Ragdoll the selected part and connected pieces. Drag a part to pick it up.'
                  : 'Ragdoll the selected part as one piece. Drag to pick it up.'
                : ragdollSubParts
                  ? 'Ragdoll the whole model at its joints. Drag a part to pick it up.'
                  : 'Let the whole model fall as one piece. Drag to pick it up.'
            }
            onClick={() => {
              setRagdollOn((on) => {
                const next = !on
                if (next) {
                  setSkeletonOn(false)
                  setEditing(true)
                  setTool('orbit')
                  viewRef.current?.pauseAnim()
                }
                return next
              })
            }}
          >
            Ragdoll
          </button>
          <span className="dock-gap" />
          <button
            type="button"
            disabled={!hasModel}
            onClick={() => {
              viewRef.current?.ground()
              const next = viewRef.current?.captureSpec(spec)
              if (next) setSpec(next)
            }}
          >
            Ground
          </button>
          <button
            type="button"
            disabled={!hasModel}
            onClick={() => {
              viewRef.current?.recenter()
              const next = viewRef.current?.captureSpec(spec)
              if (next) setSpec(next)
            }}
          >
            Recenter
          </button>
          <button
            type="button"
            disabled={!hasModel}
            title="Rest the whole model on y = 0 and center it on x = 0, z = 0"
            onClick={() => {
              viewRef.current?.groundAndCenterModel()
              const next = viewRef.current?.captureSpec(spec)
              if (next) setSpec(next)
              setNotice('Grounded and centered model')
            }}
          >
            Ground &amp; center
          </button>
          <span className="dock-gap" />
          <button
            type="button"
            className={showTextures ? 'active' : ''}
            disabled={!hasModel || !canShowTextures}
            title={
              canShowTextures
                ? showTextures
                  ? 'Hide imported textures'
                  : 'Show textures from the imported file'
                : 'No texture in this model'
            }
            onClick={() => setShowTextures((on) => !on)}
          >
            Textures
          </button>
          <span className="dock-gap" />
          <button
            type="button"
            disabled={!canUndo}
            aria-disabled={!canUndo}
            onClick={() => {
              if (!canUndo) return
              onUndo()
            }}
          >
            Undo
          </button>
          <button
            type="button"
            disabled={!canRedo}
            aria-disabled={!canRedo}
            onClick={() => {
              if (!canRedo) return
              onRedo()
            }}
          >
            Redo
          </button>
        </div>

        {hasModel && skeletonOn && (
          <div className="skeleton-dock">
            <strong>Skeleton</strong>
            <div className="part-list">
              <button
                type="button"
                disabled={!selectedPartId || selectedIsGroup || partHasBone}
                title={
                  !selectedPartId
                    ? 'Select a part first'
                    : selectedIsGroup
                      ? 'Pick a part, not a group'
                      : partHasBone
                        ? 'This part already has a bone'
                        : 'Add a bone along the longest line inside the part'
                }
                onClick={() => {
                  if (!selectedPartId) return
                  const info = viewRef.current?.addBone(selectedPartId)
                  if (info) setBones(info)
                  syncSpecFromView()
                }}
              >
                Add bone
              </button>
              <button
                type="button"
                disabled={!selectedBone}
                onClick={() => {
                  if (!selectedBone) return
                  const info = viewRef.current?.removeBone(selectedBone.id)
                  if (info) setBones(info)
                  syncSpecFromView()
                }}
              >
                Remove
              </button>
            </div>
            {selectedBone ? (
              <>
                <label className="field">
                  Mocap role
                  <select
                    value={selectedBone.role ?? ''}
                    onChange={(e) => {
                      const value = e.target.value
                      const role = HUMANOID_ROLES.includes(value as HumanoidRole)
                        ? (value as HumanoidRole)
                        : null
                      const info = viewRef.current?.setBoneRole(selectedBone.id, role)
                      if (info) setBones(info)
                      syncSpecFromView()
                    }}
                  >
                    <option value="">Not assigned</option>
                    {HUMANOID_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {HUMANOID_ROLE_LABELS[role]}
                        {REQUIRED_HUMANOID_ROLES.includes(role) ? ' *' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Join to
                  <select
                    value={parentLink?.parent ?? ''}
                    onChange={(e) => {
                      const parentId = e.target.value
                      const info = parentId
                        ? viewRef.current?.linkBones(parentId, selectedBone.id)
                        : viewRef.current?.unlinkBone(selectedBone.id)
                      if (info) setBones(info)
                      syncSpecFromView()
                    }}
                  >
                    <option value="">No joint</option>
                    {bones.bones
                      .filter((bone) => bone.id !== selectedBone.id)
                      .map((bone) => (
                        <option key={bone.id} value={bone.id}>
                          {boneName(bone.id)}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            ) : (
              <span>Select a part, then add a bone. Translate or rotate to move it — it shortens if it would leave the mesh.</span>
            )}
            <div className="skeleton-roles">
              <span className="label">Mocap list</span>
              {HUMANOID_ROLES.map((role) => {
                const assignedId = bones.assigned[role]
                const required = REQUIRED_HUMANOID_ROLES.includes(role)
                const onSelected = assignedId === selectedBone?.id
                return (
                  <button
                    key={role}
                    type="button"
                    className={`${assignedId ? 'assigned' : 'missing'}${required ? ' required' : ''}${onSelected ? ' active' : ''}`}
                    disabled={!selectedBone}
                    onClick={() => {
                      if (!selectedBone) return
                      const info = viewRef.current?.setBoneRole(selectedBone.id, onSelected ? null : role)
                      if (info) setBones(info)
                      syncSpecFromView()
                    }}
                  >
                    <span>
                      {HUMANOID_ROLE_LABELS[role]}
                      {required ? ' *' : ''}
                    </span>
                    <span>{assignedId ? boneName(assignedId) : required ? 'needed' : 'optional'}</span>
                  </button>
                )
              })}
            </div>
            <span>
              {REQUIRED_HUMANOID_ROLES.filter((role) => !bones.assigned[role]).length
                ? `Still need ${REQUIRED_HUMANOID_ROLES.filter((role) => !bones.assigned[role])
                    .map((role) => HUMANOID_ROLE_LABELS[role])
                    .join(', ')} for live pose.`
                : 'Required mocap bones are assigned. Pose can follow a body.'}
            </span>
          </div>
        )}

        {hasModel && ragdollOn && (
          <div className="ragdoll-dock">
            <strong>Ragdoll</strong>
            <div className="part-list">
              <button
                type="button"
                className={ragdollSubParts ? 'active' : ''}
                aria-pressed={ragdollSubParts}
                onClick={() => setRagdollSubParts((on) => !on)}
              >
                Sub-parts
              </button>
            </div>
            <span>
              {selectedPartId
                ? ragdollSubParts
                  ? `Flopping ${selectedNode?.label ?? 'the selection'} and every piece connected under it. Drag a part to pick it up, then let go to drop.`
                  : `Flopping ${selectedNode?.label ?? 'the selection'} as one piece. Drag to pick it up, then let go to drop.`
                : ragdollSubParts
                  ? 'Whole model flopping at the joints. Drag a part to pick it up, then let go to drop. Select a part to flop only that piece.'
                  : 'Whole model falling as one rigid piece. Drag to pick it up, then let go to drop. Tick Sub-parts to flop at the joints.'}
            </span>
          </div>
        )}

        {hasModel && animOpen && (
          <div className="timeline-dock">
            <div className="timeline-actions">
              <button
                type="button"
                disabled={clip.keys.length < 2}
                onClick={() => {
                  if (clip.playing) viewRef.current?.pauseAnim()
                  else viewRef.current?.playAnim()
                }}
              >
                {clip.playing ? 'Pause' : 'Play'}
              </button>
              <button type="button" onClick={() => viewRef.current?.addAnimFrame()}>
                Add frame
              </button>
              <button type="button" disabled={!clip.selectedId} onClick={() => viewRef.current?.updateAnimFrame()}>
                Save frame
              </button>
              <button
                type="button"
                disabled={!clip.selectedId || clip.keys.length < 1}
                onClick={() => {
                  if (clip.selectedId) viewRef.current?.deleteAnimFrame(clip.selectedId)
                }}
              >
                Delete
              </button>
              <button
                type="button"
                className={captureOn ? 'active' : ''}
                disabled={!canCapture}
                title={
                  canCapture
                    ? 'Drive the skeleton from a webcam'
                    : 'Needs a humanoid kit (hips, split arms and legs)'
                }
                onClick={() => {
                  if (captureOn) {
                    setCaptureOn(false)
                    return
                  }
                  viewRef.current?.snapshotRest()
                  setCaptureMode('clip')
                  setCaptureOn(true)
                }}
              >
                {captureOn ? 'Close camera' : 'Capture'}
              </button>
              <button
                type="button"
                disabled={clip.keys.length < 2}
                onClick={() => {
                  void (async () => {
                    const api = viewRef.current
                    if (!api) return
                    try {
                      const blob = await api.exportAnimatedGlb()
                      const filename =
                        (current?.filename ?? 'model').replace(/\.(json|glb)$/i, '') + '-anim.glb'
                      const saved = await saveGlb(filename, blob)
                      const a = document.createElement('a')
                      a.href = URL.createObjectURL(blob)
                      a.download = saved.filename
                      a.click()
                      setNotice(`Exported animation ${saved.filename}`)
                      setError(null)
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Animation export failed')
                    }
                  })()
                }}
              >
                Export clip
              </button>
              <span>
                {clip.keys.length} frame{clip.keys.length === 1 ? '' : 's'} · {clip.playhead.toFixed(2)}s / {clip.duration.toFixed(2)}s
              </span>
            </div>
            <div className="timeline-track">
              <input
                type="range"
                min={0}
                max={clip.duration}
                step={0.01}
                value={Math.min(clip.playhead, clip.duration)}
                aria-label="Animation playhead"
                onChange={(e) => viewRef.current?.setAnimPlayhead(Number(e.target.value))}
              />
              {clip.keys.length <= 80 &&
                clip.keys.map((key) => (
                  <button
                    key={key.id}
                    type="button"
                    className={`timeline-key${clip.selectedId === key.id ? ' active' : ''}`}
                    style={{ left: `${(key.time / Math.max(clip.duration, 0.01)) * 100}%` }}
                    title={`${key.time.toFixed(2)}s`}
                    onClick={() => viewRef.current?.selectAnimFrame(key.id)}
                  />
                ))}
            </div>
            {captureOn && captureMode === 'clip' && (
              <div className="mocap-panel">
                <div className="mocap-preview">
                  <video ref={videoRef} playsInline muted autoPlay />
                  <canvas ref={poseCanvasRef} />
                  {poseCountdown != null && poseCountdown > 0 && (
                    <div className="mocap-countdown" aria-live="assertive">
                      {poseCountdown}
                    </div>
                  )}
                </div>
                <div className="mocap-actions">
                  <button
                    type="button"
                    disabled={captureBusy}
                    onClick={() => beginCalibration(350)}
                  >
                    Calibrate
                  </button>
                  <button
                    type="button"
                    disabled={!calibrated || captureBusy}
                    onClick={() => {
                      if (recording) {
                        setRecording(false)
                        setMocapHint('Recording stopped. Play the timeline or export the clip.')
                        return
                      }
                      recordStartedRef.current = performance.now()
                      lastRecordMsRef.current = 0
                      viewRef.current?.replaceSkeletalClip([])
                      setRecording(true)
                      setMocapHint('Recording…')
                    }}
                  >
                    {recording ? 'Stop' : 'Record'}
                  </button>
                  <button
                    type="button"
                    className="primary slim"
                    disabled={!calibrated || captureBusy}
                    onClick={onCaptureDefaultPose}
                  >
                    Save pose
                  </button>
                  {POSE_DELAYS.map((seconds) => (
                    <button
                      key={seconds}
                      type="button"
                      className={poseTimer === seconds && poseCountdown != null ? 'active' : ''}
                      disabled={!calibrated || captureBusy}
                      onClick={() => startPoseCountdown(seconds)}
                    >
                      {seconds}s
                    </button>
                  ))}
                  {cameras.length > 1 && (
                    <select
                      className="mocap-camera"
                      aria-label="Mocap camera"
                      value={cameraId}
                      disabled={captureBusy}
                      onChange={(e) => onSelectCamera(e.target.value)}
                    >
                      {cameras.map((cam) => (
                        <option key={cam.deviceId} value={cam.deviceId}>
                          {cam.label}
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    className="mocap-select"
                    aria-label="Pose model quality"
                    title="Pose tracking model accuracy"
                    value={poseQuality}
                    disabled={captureBusy}
                    onChange={(e) => onSelectQuality(e.target.value as PoseQuality)}
                  >
                    {POSE_QUALITY_OPTIONS.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.label}
                      </option>
                    ))}
                  </select>
                  <select
                    className="mocap-select"
                    aria-label="Mocap smoothing"
                    title="Temporal filter for jitter reduction"
                    value={mocapSmoothing}
                    onChange={(e) => onSelectSmoothing(e.target.value as MocapSmoothing)}
                  >
                    {MOCAP_SMOOTHING_OPTIONS.map((s) => (
                      <option key={s.id} value={s.id}>
                        Filter: {s.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={mocapGroundFeet ? 'active' : ''}
                    aria-pressed={mocapGroundFeet}
                    title="Keep stance foot planted on the floor and damp horizontal skate"
                    onClick={onToggleGroundFeet}
                  >
                    Pin feet
                  </button>
                  <span>{mocapHint}</span>
                </div>
              </div>
            )}
            <p>
              {captureOn && captureMode === 'clip'
                ? 'Calibrate from whatever is in frame, then record. Hidden limbs stay put. The clip exports as a GLB for Three.js AnimationMixer.'
                : 'Add a frame, mutate the model, then add the next. Games load the exported GLB with Three.js AnimationMixer.'}
            </p>
          </div>
        )}

        {captureOn && captureMode === 'pose' && (
          <div className="mocap-dock">
            <div className="mocap-panel">
              <div className="mocap-preview">
                <video ref={videoRef} playsInline muted autoPlay />
                <canvas ref={poseCanvasRef} />
                {poseCountdown != null && poseCountdown > 0 && (
                  <div className="mocap-countdown" aria-live="assertive">
                    {poseCountdown}
                  </div>
                )}
              </div>
              <div className="mocap-actions">
                <button
                  type="button"
                  className="primary slim"
                  disabled={!calibrated || captureBusy}
                  onClick={onCaptureDefaultPose}
                >
                  Capture pose
                </button>
                <div className="mocap-delays">
                  {POSE_DELAYS.map((seconds) => (
                    <button
                      key={seconds}
                      type="button"
                      className={poseTimer === seconds && poseCountdown != null ? 'active' : ''}
                      disabled={!calibrated || captureBusy}
                      onClick={() => startPoseCountdown(seconds)}
                    >
                      {seconds}s
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={captureBusy}
                  onClick={() => beginCalibration(350)}
                >
                  Recalibrate
                </button>
                {cameras.length > 1 && (
                  <select
                    className="mocap-camera"
                    aria-label="Mocap camera"
                    value={cameraId}
                    disabled={captureBusy}
                    onChange={(e) => onSelectCamera(e.target.value)}
                  >
                    {cameras.map((cam) => (
                      <option key={cam.deviceId} value={cam.deviceId}>
                        {cam.label}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  className="mocap-select"
                  aria-label="Pose model quality"
                  title="Pose tracking model accuracy"
                  value={poseQuality}
                  disabled={captureBusy}
                  onChange={(e) => onSelectQuality(e.target.value as PoseQuality)}
                >
                  {POSE_QUALITY_OPTIONS.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.label}
                    </option>
                  ))}
                </select>
                <select
                  className="mocap-select"
                  aria-label="Mocap smoothing"
                  title="Temporal filter for jitter reduction"
                  value={mocapSmoothing}
                  onChange={(e) => onSelectSmoothing(e.target.value as MocapSmoothing)}
                >
                  {MOCAP_SMOOTHING_OPTIONS.map((s) => (
                    <option key={s.id} value={s.id}>
                      Filter: {s.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={mocapGroundFeet ? 'active' : ''}
                  aria-pressed={mocapGroundFeet}
                  title="Keep stance foot planted on the floor and damp horizontal skate"
                  onClick={onToggleGroundFeet}
                >
                  Pin feet
                </button>
                <button type="button" onClick={() => setCaptureOn(false)}>
                  Close camera
                </button>
                <span>{mocapHint}</span>
              </div>
            </div>
            <p>
              The model follows your body, face, and hands. Drag in the viewport to orbit — the camera keeps
              that angle as you or the webcam move. Capture pose saves it now, or use 3s / 5s / 10s to get
              into position first.
            </p>
          </div>
        )}

        {hasModel && editingNodes && (
          <div className="brush-dock">
            <span>Click a vertex for the move gizmo. Right-click to add one. Zoom in on dense scans to reveal more nodes.</span>
          </div>
        )}

        {hasModel && cutting && (
          <div className="cut-dock">
            <strong>Plane cut</strong>
            <span>
              {cutLoop.count >= 3
                ? `Plane fitted to ${cutLoop.count} nodes — Cut splits the mesh on that plane.`
                : cutLoop.count
                  ? `${cutLoop.count} node${cutLoop.count === 1 ? '' : 's'} — add ${3 - cutLoop.count} more to define the plane.`
                  : 'Click nodes along the cut. Three or more fit a plane through them.'}
            </span>
            <div className="part-list">
              <button
                type="button"
                disabled={!cutLoop.count}
                onClick={() => viewRef.current?.undoCutNode()}
              >
                Undo last
              </button>
              <button
                type="button"
                disabled={!cutLoop.count}
                onClick={() => viewRef.current?.clearCutLoop()}
              >
                Clear
              </button>
            </div>
            <span>Drag empty space to orbit, then click the surface to add the next node. Right-click undoes the last node.</span>
            <button type="button" className="primary slim" disabled={cutLoop.count < 3} onClick={onCut}>
              Cut
            </button>
          </div>
        )}

        {hasModel && sculpting && (
          <div className="brush-dock">
            <label>
              Brush
              <input
                type="range"
                min="0.12"
                max="0.7"
                step="0.02"
                value={brushRadius}
                onChange={(e) => setBrushRadius(Number(e.target.value))}
              />
            </label>
            <label>
              Strength
              <input
                type="range"
                min="0.15"
                max="1"
                step="0.05"
                value={brushStrength}
                onChange={(e) => setBrushStrength(Number(e.target.value))}
              />
            </label>
            <span>Drag the selected part to sculpt. Drag empty space to orbit without losing the selection.</span>
          </div>
        )}

        {hasModel && !cutting && (
          <div className="inspector">
            <strong>{selectedNode?.label ?? 'Parts'}</strong>
            {selectedNode ? (
              <p className="gizmo-hint">
                {selectedIsGroup
                  ? 'This group moves as one. Click a child in the list or on the mesh to edit a piece.'
                  : selectedJoint
                    ? 'Move lifts the whole figure — green arrow is up. Rotate poses this joint. Raise it off the ground before posing the legs.'
                    : 'Click an arrow or coloured plane, then drag. Shift-click to add to a group. Double-click a part to select its group.'}
              </p>
            ) : (
              <p className="gizmo-hint">Add a shape, or click a part to select it.</p>
            )}
            {selectedPart && !selectedIsGroup ? (
              <label>
                Colour
                <input
                  type="color"
                  value={selectedColor}
                  onPointerDown={() => commitHistory()}
                  onChange={(e) => {
                    const color = e.target.value
                    updateSelectedPart(selectedPart.id, { color })
                  }}
                />
              </label>
            ) : null}
            {selectedModelPart && !selectedIsGroup ? (
              <div className="shape-controls">
                <label className="shape-select">
                  <span>Shape</span>
                  <select
                    aria-label="Part shape"
                    value={selectedModelPart.shape}
                    onChange={(e) => {
                      commitHistory()
                      updateSelectedPart(selectedModelPart.id, { shape: e.target.value as PartShape })
                    }}
                  >
                    {PART_SHAPES.map((shape) => (
                      <option key={shape} value={shape}>
                        {PART_SHAPE_LABELS[shape]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="shape-slider">
                  <span>Rough</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={selectedModelPart.roughness ?? 0.72}
                    onPointerDown={() => commitHistory()}
                    onChange={(e) =>
                      updateSelectedPart(selectedModelPart.id, { roughness: Number(e.target.value) })
                    }
                  />
                  <strong>{(selectedModelPart.roughness ?? 0.72).toFixed(2)}</strong>
                </label>
                <label className="shape-slider">
                  <span>Metal</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={selectedModelPart.metalness ?? 0.05}
                    onPointerDown={() => commitHistory()}
                    onChange={(e) =>
                      updateSelectedPart(selectedModelPart.id, { metalness: Number(e.target.value) })
                    }
                  />
                  <strong>{(selectedModelPart.metalness ?? 0.05).toFixed(2)}</strong>
                </label>
                {selectedModelPart.shape === 'lathe' ? (
                  <div className="shape-block">
                    <span className="label">Lathe profile</span>
                    <div className="part-list">
                      {LATHE_PRESETS.map((preset) => {
                        const active =
                          JSON.stringify(selectedModelPart.profile ?? LATHE_PRESETS[0].profile) ===
                          JSON.stringify(preset.profile)
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className={active ? 'active' : ''}
                            onClick={() => {
                              commitHistory()
                              updateSelectedPart(selectedModelPart.id, { profile: preset.profile })
                            }}
                          >
                            {preset.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ) : null}
                {selectedModelPart.shape === 'extrude' ? (
                  <div className="shape-block">
                    <span className="label">Extrude outline</span>
                    <div className="part-list">
                      {EXTRUDE_PRESETS.map((preset) => {
                        const active =
                          JSON.stringify(selectedModelPart.outline ?? EXTRUDE_PRESETS[0].outline) ===
                          JSON.stringify(preset.outline)
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className={active ? 'active' : ''}
                            onClick={() => {
                              commitHistory()
                              updateSelectedPart(selectedModelPart.id, { outline: preset.outline })
                            }}
                          >
                            {preset.label}
                          </button>
                        )
                      })}
                    </div>
                    <label className="shape-slider">
                      <span>Depth</span>
                      <input
                        type="range"
                        min={0.05}
                        max={1.2}
                        step={0.02}
                        value={selectedModelPart.depth ?? 0.44}
                        onPointerDown={() => commitHistory()}
                        onChange={(e) =>
                          updateSelectedPart(selectedModelPart.id, { depth: Number(e.target.value) })
                        }
                      />
                      <strong>{(selectedModelPart.depth ?? 0.44).toFixed(2)}</strong>
                    </label>
                  </div>
                ) : null}
                {selectedModelPart.shape === 'tube' ? (
                  <div className="shape-block">
                    <span className="label">Tube path</span>
                    <div className="part-list">
                      {TUBE_PRESETS.map((preset) => {
                        const active =
                          JSON.stringify(selectedModelPart.path ?? TUBE_PRESETS[0].path) ===
                          JSON.stringify(preset.path)
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className={active ? 'active' : ''}
                            onClick={() => {
                              commitHistory()
                              updateSelectedPart(selectedModelPart.id, {
                                path: preset.path,
                                closed: Boolean(preset.closed),
                              })
                            }}
                          >
                            {preset.label}
                          </button>
                        )
                      })}
                    </div>
                    <label className="shape-slider">
                      <span>Radius</span>
                      <input
                        type="range"
                        min={0.02}
                        max={0.3}
                        step={0.005}
                        value={selectedModelPart.radius ?? 0.085}
                        onPointerDown={() => commitHistory()}
                        onChange={(e) =>
                          updateSelectedPart(selectedModelPart.id, { radius: Number(e.target.value) })
                        }
                      />
                      <strong>{(selectedModelPart.radius ?? 0.085).toFixed(2)}</strong>
                    </label>
                    <div className="part-list">
                      <button
                        type="button"
                        className={selectedModelPart.closed ? 'active' : ''}
                        onClick={() => {
                          commitHistory()
                          updateSelectedPart(selectedModelPart.id, { closed: !selectedModelPart.closed })
                        }}
                      >
                        {selectedModelPart.closed ? 'Closed loop: On' : 'Closed loop: Off'}
                      </button>
                    </div>
                  </div>
                ) : null}
                {(selectedModelPart.shape === 'box' || selectedModelPart.shape === 'extrude') ? (
                  <label className="shape-slider">
                    <span>Bevel</span>
                    <input
                      type="range"
                      min={0}
                      max={selectedModelPart.shape === 'box' ? 0.24 : 0.15}
                      step={0.005}
                      value={selectedModelPart.bevel ?? (selectedModelPart.shape === 'extrude' ? 0.04 : 0)}
                      onPointerDown={() => commitHistory()}
                      onChange={(e) =>
                        updateSelectedPart(selectedModelPart.id, { bevel: Number(e.target.value) })
                      }
                    />
                    <strong>
                      {(selectedModelPart.bevel ?? (selectedModelPart.shape === 'extrude' ? 0.04 : 0)).toFixed(2)}
                    </strong>
                  </label>
                ) : null}
                {ARC_SHAPES.has(selectedModelPart.shape) ? (
                  <label className="shape-slider">
                    <span>Arc</span>
                    <input
                      type="range"
                      min={15}
                      max={360}
                      step={5}
                      value={Math.round(((selectedModelPart.arc ?? Math.PI * 2) * 180) / Math.PI)}
                      onPointerDown={() => commitHistory()}
                      onChange={(e) => {
                        const deg = Number(e.target.value)
                        updateSelectedPart(selectedModelPart.id, {
                          arc: deg >= 360 ? undefined : (deg * Math.PI) / 180,
                        })
                      }}
                    />
                    <strong>{Math.round(((selectedModelPart.arc ?? Math.PI * 2) * 180) / Math.PI)}°</strong>
                  </label>
                ) : null}
                <div className="shape-block">
                  <div className="joint-limits-head">
                    <span className="label">Taper</span>
                    {selectedModelPart.taper &&
                    (selectedModelPart.taper[0] !== 1 || selectedModelPart.taper[1] !== 1) ? (
                      <button
                        type="button"
                        onClick={() => {
                          commitHistory()
                          updateSelectedPart(selectedModelPart.id, { taper: undefined })
                        }}
                      >
                        Reset
                      </button>
                    ) : null}
                  </div>
                  <label className="shape-slider">
                    <span>Bot</span>
                    <input
                      type="range"
                      min={0.1}
                      max={2.4}
                      step={0.05}
                      value={selectedModelPart.taper?.[0] ?? 1}
                      onPointerDown={() => commitHistory()}
                      onChange={(e) => {
                        const bottom = Number(e.target.value)
                        const top = selectedModelPart.taper?.[1] ?? 1
                        updateSelectedPart(selectedModelPart.id, { taper: [bottom, top] })
                      }}
                    />
                    <strong>{(selectedModelPart.taper?.[0] ?? 1).toFixed(2)}</strong>
                  </label>
                  <label className="shape-slider">
                    <span>Top</span>
                    <input
                      type="range"
                      min={0.1}
                      max={2.4}
                      step={0.05}
                      value={selectedModelPart.taper?.[1] ?? 1}
                      onPointerDown={() => commitHistory()}
                      onChange={(e) => {
                        const top = Number(e.target.value)
                        const bottom = selectedModelPart.taper?.[0] ?? 1
                        updateSelectedPart(selectedModelPart.id, { taper: [bottom, top] })
                      }}
                    />
                    <strong>{(selectedModelPart.taper?.[1] ?? 1).toFixed(2)}</strong>
                  </label>
                </div>
                <div className="shape-block">
                  <div className="joint-limits-head">
                    <span className="label">Mirror</span>
                    {selectedModelPart.mirror ? (
                      <button
                        type="button"
                        onClick={() => {
                          commitHistory()
                          const baked = viewRef.current?.bakeMirror(selectedModelPart.id)
                          const next = viewRef.current?.captureSpec(spec)
                          if (next) setSpec(next)
                          if (baked) {
                            setSelectedPartId(baked.id)
                            setSelectedPartIds([baked.id])
                            setNotice(`Split mirror into ${baked.label}`)
                          }
                        }}
                      >
                        Bake split
                      </button>
                    ) : null}
                  </div>
                  <div className="part-list">
                    {([null, 'x', 'y', 'z'] as (MirrorAxis | null)[]).map((axis) => (
                      <button
                        key={axis ?? 'off'}
                        type="button"
                        className={(selectedModelPart.mirror ?? null) === axis ? 'active' : ''}
                        onClick={() => {
                          commitHistory()
                          updateSelectedPart(selectedModelPart.id, { mirror: axis })
                        }}
                      >
                        {axis ? axis.toUpperCase() : 'Off'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
            {csgPair ? (
              <div className="shape-block">
                <span className="label">Boolean (2 selected)</span>
                <div className="part-list">
                  {(['union', 'subtract', 'intersect'] as CsgOpKind[]).map((op) => (
                    <button key={op} type="button" onClick={() => onCsg(op)}>
                      {op[0].toUpperCase() + op.slice(1)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {selectedJoint && selectedLimits ? (
              <div className="joint-limits">
                <div className="joint-limits-head">
                  <span className="label">Joint caps</span>
                  <button
                    type="button"
                    onPointerDown={() => commitHistory()}
                    onClick={() => applyJointLimits(selectedJoint.id, defaultJointLimits(selectedJoint.role))}
                  >
                    Reset
                  </button>
                </div>
                {JOINT_AXES.map((axis) => (
                  <div key={axis.key} className="joint-axis">
                    <span>{axis.label}</span>
                    <div className="joint-axis-sliders">
                      {(['min', 'max'] as const).map((side) => (
                        <label key={side} className="joint-axis-row">
                          {side}
                          <input
                            type="range"
                            min={-180}
                            max={180}
                            step={1}
                            value={selectedLimits[axis.key][side]}
                            onPointerDown={(event) => {
                              commitHistory()
                              event.currentTarget.setPointerCapture(event.pointerId)
                            }}
                            onChange={(event) => {
                              const degrees = Number(event.target.value)
                              applyJointLimits(
                                selectedJoint.id,
                                patchAxisLimit(selectedLimits, axis.key, side, degrees),
                              )
                              viewRef.current?.previewJointLimit(selectedJoint.id, axis.key, degrees)
                            }}
                            onPointerUp={() => viewRef.current?.endJointLimitPreview()}
                            onLostPointerCapture={() => viewRef.current?.endJointLimitPreview()}
                            onBlur={() => viewRef.current?.endJointLimitPreview()}
                          />
                          <strong>{selectedLimits[axis.key][side]}°</strong>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            <span className="label">Poses</span>
            <div className="pose-save">
              <input
                type="text"
                value={poseName}
                placeholder="Name this pose"
                aria-label="Pose name"
                onChange={(event) => setPoseName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    onSaveNamedPose()
                  }
                }}
              />
              <button type="button" onClick={onSaveNamedPose}>
                Save
              </button>
              <button type="button" onClick={onApplyRestPose}>
                Rest
              </button>
            </div>
            {savedPoses.length ? (
              <div className="pose-list">
                {savedPoses.map((pose) => (
                  <div key={pose.id} className={`pose-chip${activePoseId === pose.id ? ' active' : ''}`}>
                    <button type="button" onClick={() => onLoadNamedPose(pose)}>
                      {pose.name}
                    </button>
                    <button
                      type="button"
                      className="pose-chip-delete"
                      aria-label={`Delete ${pose.name}`}
                      onClick={() => onDeleteNamedPose(pose.id)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="gizmo-hint">Save the stance as it is now, then load it later.</p>
            )}
            <div className="part-list">
              <button type="button" disabled={selectedPartIds.length < 1} onClick={onGroup}>
                Group
              </button>
              <button type="button" disabled={!selectedIsGroup} onClick={onUngroup}>
                Ungroup
              </button>
            </div>
            <span className="label">Add shape</span>
            <div className="part-list">
              {PART_SHAPES.map((shape) => (
                <button key={shape} type="button" onClick={() => onAddShape(shape)}>
                  {PART_SHAPE_LABELS[shape]}
                </button>
              ))}
            </div>
            <span className="label">Add assembly</span>
            <div className="part-list">
              {ASSEMBLIES.map((item) => (
                <button key={item.id} type="button" onClick={() => onAddRecipe(item.id)}>
                  {item.label}
                </button>
              ))}
            </div>
            <span className="label">Objects</span>
            <div className="outliner">
              {outliner.map((node) => (
                <button
                  key={node.id}
                  type="button"
                  className={`${node.kind}${selectedPartIds.includes(node.id) ? ' active' : ''}${node.id === selectedPartId ? ' primary' : ''}`}
                  style={{ paddingLeft: `${0.45 + node.depth * 0.7}rem` }}
                  onClick={(event) => onSelectPart(node.id, { additive: event.shiftKey })}
                >
                  {node.kind === 'group' ? `▸ ${node.label}` : node.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {(notice || error) && (
        <div className="toasts" role="status">
          {notice && (
            <p key={`n-${notice}`} className="toast">
              {notice}
            </p>
          )}
          {error && (
            <p key={`e-${error}`} className="toast">
              {error}
            </p>
          )}
        </div>
      )}

      {newAsk && (
        <div className="modal-scrim" role="dialog" aria-modal="true" aria-labelledby="new-title">
          <div className="modal modal--new">
            <h2 id="new-title">New model</h2>
            <p>Start from a starter rig, a prop template, or a blank primitive.</p>
            <div className="new-starters">
              {STARTERS.map((starter) => (
                <button
                  key={starter.id}
                  type="button"
                  className="new-starter-btn"
                  onClick={() => onStartTemplate(starter.id)}
                >
                  <strong>{starter.label}</strong>
                  <span>{starter.hint}</span>
                </button>
              ))}
            </div>
            <div className="field">
              <span className="label">Or start from a blank shape</span>
              <div className="part-list">
                {PART_SHAPES.map((shape) => (
                  <button key={shape} type="button" onClick={() => onAddShape(shape, true)}>
                    {PART_SHAPE_LABELS[shape]}
                  </button>
                ))}
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="chrome-btn" onClick={() => setNewAsk(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {cutPieces && (
        <div className="modal-scrim" role="dialog" aria-modal="true" aria-labelledby="cut-title">
          <div className="modal">
            <h2 id="cut-title">Name the new pieces</h2>
            <p>Each disconnected chunk is its own object. Give every piece a name.</p>
            <div className="cut-labels">
              {cutPieces.map((piece, index) => (
                <label key={piece.id}>
                  Piece {index + 1}
                  <input
                    type="text"
                    value={piece.label}
                    placeholder={`e.g. ${index === 0 ? 'head' : index === 1 ? 'body' : 'shard'}`}
                    onFocus={() => {
                      onSelectPart(piece.id)
                      viewRef.current?.updatePart(piece.id, {})
                    }}
                    onChange={(e) => {
                      const label = e.target.value
                      setCutPieces((current) =>
                        current?.map((item) => (item.id === piece.id ? { ...item, label } : item)) ?? null,
                      )
                    }}
                  />
                </label>
              ))}
            </div>
            <div className="modal-actions">
              <button type="button" className="primary slim" disabled={cutPieces.some((piece) => !piece.label.trim())} onClick={onConfirmCutLabels}>
                Save names
              </button>
            </div>
          </div>
        </div>
      )}
      {saveAsk && (
        <div className="modal-scrim" role="dialog" aria-modal="true" aria-labelledby="save-title">
          <div className="modal">
            <h2 id="save-title">Save model</h2>
            <p>Name this save. The skeleton is stored with the GLB so you can animate it after loading.</p>
            <form
              className="save-form"
              onSubmit={(event) => {
                event.preventDefault()
                void onConfirmSave()
              }}
            >
              <label className="field">
                <span className="label">Name</span>
                <input
                  autoFocus
                  value={saveName}
                  onChange={(event) => setSaveName(event.target.value)}
                  placeholder="my model"
                  aria-label="Save name"
                />
              </label>
              <p className="save-filename">{toGlbFilename(saveName || 'model')}</p>
              <div className="modal-actions">
                <button type="button" className="chrome-btn" onClick={() => setSaveAsk(false)} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="primary slim" disabled={saving || !saveName.trim()}>
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {importAsk && (
        <div className="modal-scrim" role="dialog" aria-modal="true" aria-labelledby="import-title">
          <div className="modal modal--import">
            <h2 id="import-title">Import model</h2>
            <p>Open a recent save, or load a file from disk.</p>
            <button type="button" className="primary slim import-disk" onClick={onPickFromDisk}>
              From disk…
            </button>
            <div className="import-recent">
              <span className="label">Recent</span>
              {recentLoading ? (
                <p>Looking in generated/…</p>
              ) : recentModels.length ? (
                <div className="import-recent-list">
                  {recentModels.map((item) => (
                    <button
                      key={item.filename}
                      type="button"
                      disabled={Boolean(importingRecent)}
                      onClick={() => void onImportRecent(item)}
                    >
                      <span className="import-recent-name">{recentLabel(item.filename)}</span>
                      <span className="import-recent-meta">
                        {item.kind.toUpperCase()} · {formatAgo(item.mtime)}
                        {importingRecent === item.filename ? ' · Opening…' : ''}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p>No saved models yet. Use From disk or Save a model first.</p>
              )}
            </div>
            <div className="modal-actions">
              <button type="button" className="chrome-btn" onClick={() => setImportAsk(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      {overwriteAsk && importedSource && (
        <div className="modal-scrim" role="dialog" aria-modal="true" aria-labelledby="overwrite-title">
          <div className="modal">
            <h2 id="overwrite-title">Overwrite original file?</h2>
            <p>
              This will replace <strong>{importedSource.name}</strong> on disk with the edited model in the
              same format. That file will be overwritten.
            </p>
            <div className="modal-actions">
              <button type="button" className="chrome-btn" onClick={() => setOverwriteAsk(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="chrome-btn"
                onClick={() => {
                  setOverwriteAsk(false)
                  openSaveAs()
                }}
              >
                Save a copy
              </button>
              <button type="button" className="danger-btn" onClick={() => void onOverwrite()}>
                Overwrite file
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function mimeForKind(kind: string): string {
  if (kind === 'glb') return 'model/gltf-binary'
  if (kind === 'gltf') return 'model/gltf+json'
  if (kind === 'obj') return 'model/obj'
  if (kind === 'json') return 'application/json'
  return 'application/octet-stream'
}

function recentLabel(filename: string): string {
  return stripModelExt(filename).replace(/^\d{10,}-/, '') || filename
}

function formatAgo(mtime: number): string {
  const sec = Math.max(0, (Date.now() - mtime) / 1000)
  if (sec < 45) return 'just now'
  if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))}m ago`
  if (sec < 86400) return `${Math.max(1, Math.round(sec / 3600))}h ago`
  if (sec < 86400 * 7) return `${Math.max(1, Math.round(sec / 86400))}d ago`
  return new Date(mtime).toLocaleDateString()
}

export default App
