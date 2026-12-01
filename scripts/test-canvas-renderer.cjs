const { buildSync } = require('esbuild')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { spawnSync } = require('node:child_process')
const dir = mkdtempSync(join(tmpdir(), 'canvas-renderer-test-'))
try {
  const output = join(dir, 'canvas.js')
  buildSync({ entryPoints: ['src/renderer/src/features/WhiteboardCanvas.tsx'], bundle: true, platform: 'browser', format: 'iife', globalName: 'canvasBenchmark', outfile: output, loader: { '.css': 'empty', '.ttf': 'file', '.png': 'file' }, logLevel: 'silent' })
  const result = spawnSync(require('electron'), ['tests/canvas-renderer.electron.cjs', output], { stdio: 'inherit' })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally { rmSync(dir, { recursive: true, force: true }) }
