const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { buildSync } = require('esbuild')
const dir = mkdtempSync(join(tmpdir(), 'canvas-drag-'))
const output = join(dir, 'drag.cjs')
buildSync({ entryPoints: ['src/renderer/src/features/canvas-drag.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: output, logLevel: 'silent' })
const { canvasDragBounds } = require(output)
after(() => rmSync(dir, { recursive: true, force: true }))

test('拖动和缩放限制在画布内，保留原始几何信息', () => {
  const item = { x: .2, y: .3, w: .4, h: .2 }
  assert.deepEqual(canvasDragBounds(item, { x: .7, y: .7 }, { x: .1, y: .1 }, false), { x: .6, y: .6, w: .4, h: .2 })
  assert.deepEqual(canvasDragBounds(item, { x: 2, y: -1 }, { x: 0, y: 0 }, false), { x: .6, y: 0, w: .4, h: .2 })
  assert.deepEqual(canvasDragBounds(item, { x: 2, y: .3 }, { x: 0, y: 0 }, true), { x: .2, y: .3, w: .8, h: .03 })
  assert.deepEqual(item, { x: .2, y: .3, w: .4, h: .2 })
})
