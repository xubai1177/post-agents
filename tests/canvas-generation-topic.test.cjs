const { test } = require('node:test')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const { mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const dir = mkdtempSync(join(tmpdir(), 'canvas-topic-'))
try {
 const outfile = join(dir, 'topic.cjs')
 buildSync({ entryPoints: ['src/renderer/src/features/canvas-generation-topic.ts'], bundle: true, platform: 'node', outfile, logLevel: 'silent' })
 const { latestCanvasGenerationTopic } = require(outfile)
 test('使用当前工程最近的生成输入，包含未完成的替换记录', () => {
  const records = [{ projectId: 'other', targetProjectId: null, topic: '其他工程' }, { projectId: null, targetProjectId: 'current', topic: '最近输入' }, { projectId: 'current', targetProjectId: null, topic: '早先输入' }]
  assert.equal(latestCanvasGenerationTopic(records, 'current'), '最近输入')
  assert.equal(latestCanvasGenerationTopic(records, 'other'), '其他工程')
  assert.equal(latestCanvasGenerationTopic(records, 'new'), undefined)
 })
} finally { rmSync(dir, { recursive: true, force: true }) }
