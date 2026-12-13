import type { ModelSpec } from './spec'

export type RecentModel = {
  filename: string
  url: string
  mtime: number
  size: number
  kind: string
}

const RECENT_PIN_KEY = 'meshbench.recent-models'
const RECENT_PIN_MAX = 12

function readPinnedModels(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_PIN_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(parsed) ? parsed.filter((name): name is string => typeof name === 'string') : []
  } catch {
    return []
  }
}

export function pinRecentModel(filename: string): void {
  const name = filename.trim()
  if (!name) return
  const next = [name, ...readPinnedModels().filter((item) => item !== name)].slice(0, RECENT_PIN_MAX)
  try {
    localStorage.setItem(RECENT_PIN_KEY, JSON.stringify(next))
  } catch {
    /* quota / private mode */
  }
}

export async function listRecentModels(): Promise<RecentModel[]> {
  const res = await fetch('/api/models')
  if (!res.ok) throw new Error('Could not list saved models')
  const data = (await res.json()) as { files?: RecentModel[] }
  const files = Array.isArray(data.files) ? data.files : []
  const byName = new Map(files.map((file) => [file.filename, file]))
  const ordered: RecentModel[] = []
  const seen = new Set<string>()
  for (const name of readPinnedModels()) {
    const hit = byName.get(name)
    if (!hit) continue
    ordered.push(hit)
    seen.add(name)
  }
  for (const file of files) {
    if (seen.has(file.filename)) continue
    ordered.push(file)
  }
  return ordered.slice(0, 16)
}

export async function saveGlb(filename: string, blob: Blob): Promise<{ url: string; filename: string }> {
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  const res = await fetch('/api/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename,
      glb: btoa(binary),
    }),
  })
  if (!res.ok) throw new Error(await res.text())
  return (await res.json()) as { url: string; filename: string }
}

export async function saveSpec(filename: string, spec: ModelSpec): Promise<{ url: string; filename: string }> {
  const res = await fetch('/api/save-spec', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename, spec }),
  })
  if (!res.ok) throw new Error(await res.text())
  return (await res.json()) as { url: string; filename: string }
}
