const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { buildSync } = require('esbuild')
const dir = mkdtempSync(join(tmpdir(), 'canvas-fingerprint-'))
const output = join(dir, 'fingerprint.cjs')
buildSync({ entryPoints: ['src/renderer/src/features/canvas-fingerprint.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: output, logLevel: 'silent' })
const { createCanvasFingerprint } = require(output)
after(() => rmSync(dir, { recursive: true, force: true }))

test('保存快照、编辑、撤销及图片变化可正确比较', () => {
  const fingerprint = createCanvasFingerprint()
  const image = 'data:image/png;base64,AAAA'
  const saved = { assets: [{ image }], panels: [{ items: [{ image, text: '原文' }] }] }
  const baseline = fingerprint(saved)
  assert.equal(fingerprint(structuredClone(saved)), baseline)
  assert.notEqual(fingerprint({ ...saved, panels: [{ items: [{ image, text: '修改' }] }] }), baseline)
  assert.notEqual(fingerprint({ ...saved, assets: [{ image: 'data:image/png;base64,BBBB' }] }), baseline)
  assert.equal(fingerprint(saved), baseline)
})
