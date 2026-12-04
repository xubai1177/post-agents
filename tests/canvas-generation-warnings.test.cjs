const { test } = require('node:test')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const { mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const dir = mkdtempSync(join(tmpdir(), 'canvas-result-'))
try {
 const outfile = join(dir, 'warnings.cjs')
 buildSync({ entryPoints: ['src/renderer/src/features/canvas-generation-warnings.ts'], bundle: true, platform: 'node', outfile, logLevel: 'silent' })
 const { groupCanvasGenerationWarnings } = require(outfile)
 test('生成结果按画布汇总失败图片并保留其他警告', () => {
  const warnings = ['画布 2 的图片生成失败，可在画布中重试：第二张', '分镜修订未完成', '画布 1 的图片生成失败，可在画布中重试：第一张', '画布 2 的图片生成失败，可在画布中重试：第三张', '请在生成记录中查看内容与画面检查结果。']
  assert.deepEqual(groupCanvasGenerationWarnings(warnings, true), { images: [[1, ['第一张']], [2, ['第二张', '第三张']]], other: ['分镜修订未完成'] })
  assert.deepEqual(groupCanvasGenerationWarnings([warnings[4]], false).other, ['内容与画面检查结果暂不可用。'])
 })
} finally { rmSync(dir, { recursive: true, force: true }) }
