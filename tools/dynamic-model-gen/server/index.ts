import cors from 'cors'
import express from 'express'
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const OUTPUT_DIR = path.join(ROOT, 'generated')
const MODEL_EXTS = new Set(['.glb', '.gltf', '.obj', '.json'])

const app = express()
app.use(cors())
app.use(express.json({ limit: '40mb' }))
app.use('/generated', express.static(OUTPUT_DIR))

app.get('/', (_req, res) => {
  res.redirect(302, 'http://localhost:5174/')
})

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.get('/api/models', async (_req, res) => {
  await mkdir(OUTPUT_DIR, { recursive: true })
  const names = await readdir(OUTPUT_DIR)
  const files: { filename: string; url: string; mtime: number; size: number; kind: string }[] = []
  for (const name of names) {
    const ext = path.extname(name).toLowerCase()
    if (!MODEL_EXTS.has(ext)) continue
    const info = await stat(path.join(OUTPUT_DIR, name))
    if (!info.isFile()) continue
    files.push({
      filename: name,
      url: `/generated/${encodeURIComponent(name)}`,
      mtime: info.mtimeMs,
      size: info.size,
      kind: ext.slice(1),
    })
  }
  files.sort((a, b) => b.mtime - a.mtime)
  res.json({ files: files.slice(0, 40) })
})

app.post('/api/save', async (req, res) => {
  const filenameRaw = String(req.body?.filename ?? 'model.glb')
  const filename = path.basename(filenameRaw).replace(/[^\w.-]+/g, '-') || 'model.glb'
  const glb = String(req.body?.glb ?? '')
  if (!glb) {
    res.status(400).json({ error: 'Missing glb' })
    return
  }
  await mkdir(OUTPUT_DIR, { recursive: true })
  await writeFile(path.join(OUTPUT_DIR, filename), Buffer.from(glb, 'base64'))
  res.json({ url: `/generated/${filename}`, filename })
})

app.post('/api/save-spec', async (req, res) => {
  const filenameRaw = String(req.body?.filename ?? 'model.json')
  const base = path.basename(filenameRaw).replace(/[^\w.-]+/g, '-') || 'model.json'
  const filename = base.toLowerCase().endsWith('.json') ? base : `${base.replace(/\.[^.]+$/, '')}.json`
  const spec = req.body?.spec
  if (!spec || typeof spec !== 'object') {
    res.status(400).json({ error: 'Missing spec' })
    return
  }
  await mkdir(OUTPUT_DIR, { recursive: true })
  await writeFile(path.join(OUTPUT_DIR, filename), JSON.stringify(spec, null, 2))
  res.json({ url: `/generated/${filename}`, filename })
})

app.listen(8788, () => {
  console.log('Meshbench API http://127.0.0.1:8788')
})
