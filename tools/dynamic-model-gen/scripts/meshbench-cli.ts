import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { buildGroupFromSpec, disposeBuiltGroup, groundAndCenterSpec } from '../src/lib/buildMesh'
import { renderContactSheetPng } from './contactSheet'
import { MESHBENCH_KEY, packMeshbenchExtras, sanitizeExportUserData } from '../src/lib/meshbenchFile'
import type { ModelSpec } from '../src/lib/spec'
import { validateSpec } from '../src/lib/validateSpec'

class NodeFileReader {
  result: ArrayBuffer | string | null = null
  onload: ((ev: { target: NodeFileReader }) => void) | null = null
  onloadend: ((ev: { target: NodeFileReader }) => void) | null = null
  readAsArrayBuffer(blob: Blob) {
    void blob.arrayBuffer().then((buf) => {
      this.result = buf
      const ev = { target: this }
      this.onload?.(ev)
      this.onloadend?.(ev)
    })
  }
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((buf) => {
      this.result = `data:application/octet-stream;base64,${Buffer.from(buf).toString('base64')}`
      const ev = { target: this }
      this.onload?.(ev)
      this.onloadend?.(ev)
    })
  }
}
;(globalThis as { FileReader?: typeof NodeFileReader }).FileReader = NodeFileReader

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'model'
  )
}

async function exportSpecToGlb(spec: ModelSpec): Promise<Buffer> {
  const root = buildGroupFromSpec(spec)
  root.userData[MESHBENCH_KEY] = packMeshbenchExtras({ spec })
  sanitizeExportUserData(root)
  try {
    const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
      new GLTFExporter().parse(
        root,
        (res) => {
          if (res instanceof ArrayBuffer) resolve(res)
          else reject(new Error('Expected binary GLB output'))
        },
        (err) => reject(err),
        { binary: true },
      )
    })
    return Buffer.from(buf)
  } finally {
    disposeBuiltGroup(root)
  }
}

function parseArgs(argv: string[]) {
  const opts = {
    input: '',
    outDir: '',
    png: '',
    glb: '',
    noPng: false,
    noGlb: false,
    validateOnly: false,
    ground: false,
    saveGenerated: false,
    writeSpec: false,
    json: false,
    panelSize: 448,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '-h' || a === '--help') opts.help = true
    else if (a === '--validate-only') opts.validateOnly = true
    else if (a === '--ground') opts.ground = true
    else if (a === '--save-generated') opts.saveGenerated = true
    else if (a === '--write-spec') opts.writeSpec = true
    else if (a === '--no-png') opts.noPng = true
    else if (a === '--no-glb') opts.noGlb = true
    else if (a === '--json') opts.json = true
    else if (a === '--out-dir' && argv[i + 1]) opts.outDir = argv[++i]
    else if (a === '--png' && argv[i + 1]) opts.png = argv[++i]
    else if (a === '--glb' && argv[i + 1]) opts.glb = argv[++i]
    else if (a === '--size' && argv[i + 1]) opts.panelSize = Math.max(192, Math.min(1024, Number(argv[++i]) || 448))
    else if (!a.startsWith('-') && !opts.input) opts.input = a
  }
  return opts
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help || !opts.input) {
    console.log(`Meshbench CLI — validate ModelSpec JSON, render 4-angle contact sheet PNG, and export GLB.

Usage:
  npx tsx scripts/meshbench-cli.ts <spec.json> [options]

Options:
  --validate-only   Validate spec & print bounds/triangle stats without writing files
  --ground          Center XZ and ground Box3 min.y to 0 before exporting/rendering
  --save-generated  Write <slug>.json, <slug>.glb, and <slug>-sheet.png into generated/
  --write-spec      Write normalized/grounded spec JSON back to <out-dir>/<stem>.json
  --out-dir <dir>   Output directory (defaults to input directory)
  --png <path>      Output path for 4-angle contact sheet PNG
  --glb <path>      Output path for binary GLB
  --no-png          Skip contact sheet PNG
  --no-glb          Skip GLB export
  --size <px>       Panel size in pixels (default 448)
  --json            Print machine-readable JSON result`)
    process.exit(opts.help ? 0 : 1)
  }

  const inputPath = path.resolve(opts.input)
  const rawText = readFileSync(inputPath, 'utf8')
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch (err) {
    console.error(`Invalid JSON in ${inputPath}: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }

  const initial = validateSpec(parsed)
  if (!initial.ok || !initial.spec) {
    if (opts.json) {
      console.log(JSON.stringify(initial, null, 2))
    } else {
      console.error('Spec validation failed:')
      for (const e of initial.errors) console.error(`  ✗ ${e}`)
      for (const w of initial.warnings) console.warn(`  ! ${w}`)
    }
    process.exit(1)
  }

  const spec = opts.ground ? groundAndCenterSpec(initial.spec) : initial.spec
  const checked = opts.ground ? validateSpec(spec) : initial
  const finalSpec: ModelSpec = checked.spec ?? spec

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const generatedDir = path.join(rootDir, 'generated')
  const stem = slugify(finalSpec.name || path.basename(inputPath, path.extname(inputPath)))
  const outDir = opts.outDir
    ? path.resolve(opts.outDir)
    : opts.saveGenerated
      ? generatedDir
      : path.dirname(inputPath)

  const outputs: { spec?: string; png?: string; glb?: string } = {}

  if (!opts.validateOnly) {
    mkdirSync(outDir, { recursive: true })
    if (opts.saveGenerated || opts.writeSpec) {
      const specPath = path.join(outDir, `${stem}.json`)
      writeFileSync(specPath, JSON.stringify(finalSpec, null, 2))
      outputs.spec = specPath
    }
    if (!opts.noPng) {
      const pngPath = opts.png ? path.resolve(opts.png) : path.join(outDir, `${stem}-sheet.png`)
      mkdirSync(path.dirname(pngPath), { recursive: true })
      const { png } = renderContactSheetPng(finalSpec, opts.panelSize)
      writeFileSync(pngPath, png)
      outputs.png = pngPath
    }
    if (!opts.noGlb) {
      const glbPath = opts.glb ? path.resolve(opts.glb) : path.join(outDir, `${stem}.glb`)
      mkdirSync(path.dirname(glbPath), { recursive: true })
      const glb = await exportSpecToGlb(finalSpec)
      writeFileSync(glbPath, glb)
      outputs.glb = glbPath
    }
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          warnings: checked.warnings,
          stats: checked.stats,
          outputs,
        },
        null,
        2,
      ),
    )
    return
  }

  console.log(`✓ ${finalSpec.name} (${checked.stats?.parts ?? 0} parts, ${checked.stats?.triangles ?? 0} tris)`)
  if (checked.stats) {
    const b = checked.stats.bounds
    console.log(
      `  Bounds: ${b.size.map((n: number) => n.toFixed(2)).join(' × ')}m (y: ${b.min[1].toFixed(2)}..${b.max[1].toFixed(2)}m)`,
    )
  }
  for (const w of checked.warnings) console.warn(`  ! ${w}`)
  if (outputs.spec) console.log(`  Spec:  ${outputs.spec}`)
  if (outputs.png) console.log(`  Sheet: ${outputs.png}`)
  if (outputs.glb) console.log(`  GLB:   ${outputs.glb}`)
}

void main()
