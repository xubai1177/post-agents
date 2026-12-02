const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, rm } = require('node:fs/promises')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { buildSync } = require('esbuild')
const dir = mkdtempSync(join(tmpdir(), 'topic-canvas-test-'))
const electron = join(dir, 'electron.cjs'), bundle = join(dir, 'queue.cjs')
writeFileSync(electron, 'module.exports = {}')
buildSync({ stdin: { contents: "export * from './src/main/features/topics/canvas-queue'; export * from './src/main/features/topics/topic-store'", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', alias: { electron }, outfile: bundle, logLevel: 'silent' })
const { CanvasQueue, writeTopicWorkspace, readTopicWorkspace } = require(bundle)
after(() => rm(dir, { recursive: true, force: true }))
const voice = { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 }
const waitFor = async fn => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise(resolve => setTimeout(resolve, 10)) } throw Error('timed out') }
test('批量任务最多三个并发，失败后可重试，重复提交被跳过', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topic-canvas-work-'))
  try {
    const candidates = Array.from({ length: 5 }, (_, i) => ({ title: `主题${i}`, angle: '角度', reason: '', platforms: [], sourceIndexes: [], pending: [] }))
    await writeTopicWorkspace(root, { version: 1, batches: [{ id: 'batch', createdAt: '2026-01-01', batch: { request: { direction: '方向', audience: '', platforms: ['小红书'] }, candidates, sources: [], skipped: false } }], tasks: [] })
    let active = 0, max = 0, calls = 0
    const releases = []
    const generate = async () => { active++; const call = ++calls; max = Math.max(max, active); await new Promise(resolve => releases.push(resolve)); active--; if (call === 1) throw Error('失败'); return { project: { id: 'project' }, warnings: [] } }
    const queue = new CanvasQueue(() => {}, 3, generate)
    assert.equal((await queue.enqueue(root, 'batch', [0, 1, 2, 3, 4], voice)).started, 5)
    await waitFor(() => releases.length === 3)
    assert.equal(max, 3)
    assert.equal((await queue.enqueue(root, 'batch', [0, 1], voice)).skipped, 2)
    await waitFor(async () => { const release = releases.shift(); if (release) release(); return (await readTopicWorkspace(root)).canvasTasks.every(t => t.status === 'done' || t.status === 'failed') })
    assert.equal(max, 3)
    const tasks = (await readTopicWorkspace(root)).canvasTasks
    assert.equal(tasks.length, 5)
    const failed = tasks.find(task => task.status === 'failed')
    assert.ok(failed)
    await queue.retry(root, failed.id)
    await waitFor(() => releases.length > 0)
    releases.shift()()
    await waitFor(async () => (await readTopicWorkspace(root)).canvasTasks.find(task => task.id === failed.id).status === 'done')
  } finally { await rm(root, { recursive: true, force: true }) }
})
test('重新打开工作空间时保留已完成任务并标记未完成任务为中断', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topic-canvas-restart-'))
  try {
    const task = { id: 'one', batchId: 'batch', index: 0, title: '主题', topic: '主题', voice, status: 'running' }
    await writeTopicWorkspace(root, { version: 1, batches: [], tasks: [], canvasTasks: [task, { ...task, id: 'two', status: 'queued' }, { ...task, id: 'three', status: 'done', projectId: 'project' }] })
    const queue = new CanvasQueue(() => {})
    await queue.load(root)
    const tasks = (await readTopicWorkspace(root)).canvasTasks
    assert.deepEqual(tasks.map(item => item.status), ['interrupted', 'interrupted', 'done'])
    assert.equal(tasks[2].projectId, 'project')
  } finally { await rm(root, { recursive: true, force: true }) }
})
