import { createRequire } from 'node:module'
import { cpSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)

const POSE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

function copyMediapipeAssets(): Plugin {
  const root = dirname(fileURLToPath(import.meta.url))
  const copyWasm = () => {
    let wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm')
    if (!existsSync(wasmSrc)) {
      try {
        wasmSrc = join(dirname(require.resolve('@mediapipe/tasks-vision')), 'wasm')
      } catch {
        return
      }
    }
    const wasmDest = join(root, 'public/mediapipe/wasm')
    if (!existsSync(wasmSrc)) return
    mkdirSync(dirname(wasmDest), { recursive: true })
    cpSync(wasmSrc, wasmDest, { recursive: true })
  }
  const ensureTaskModel = async (url: string, destRel: string, label: string, minBytes: number) => {
    const dest = join(root, destRel)
    if (existsSync(dest) && statSync(dest).size > minBytes) return
    mkdirSync(dirname(dest), { recursive: true })
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      const zip =
        (buf[0] === 0x50 && buf[1] === 0x4b) || (buf[2] === 0x50 && buf[3] === 0x4b)
      if (buf.length < minBytes || !zip) {
        throw new Error('response is not a MediaPipe .task zip')
      }
      writeFileSync(dest, buf)
    } catch (err) {
      console.warn(`[meshbench] ${label} model not vendored:`, err)
    }
  }
  const copy = async () => {
    copyWasm()
    await Promise.all([
      ensureTaskModel(POSE_MODEL_URL, 'public/mocap/pose_landmarker_lite.task', 'pose', 1_000_000),
      ensureTaskModel(FACE_MODEL_URL, 'public/mocap/face_landmarker.task', 'face', 800_000),
      ensureTaskModel(HAND_MODEL_URL, 'public/mocap/hand_landmarker.task', 'hand', 1_000_000),
    ])
  }
  return {
    name: 'copy-mediapipe-assets',
    buildStart: copy,
    configureServer: copy,
  }
}

export default defineConfig({
  plugins: [react(), copyMediapipeAssets()],
  resolve: {
    alias: {
      '@easeupmush/shared/tool-switch': fileURLToPath(
        new URL('../../shared/toolSwitch.ts', import.meta.url),
      ),
    },
  },
  optimizeDeps: {
    exclude: ['@mediapipe/tasks-vision'],
  },
  server: {
    port: 5174,
    host: true,
    proxy: {
      '/api': 'http://127.0.0.1:8788',
      '/generated': 'http://127.0.0.1:8788',
    },
  },
})
