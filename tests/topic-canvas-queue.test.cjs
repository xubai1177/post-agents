const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { copyFile, mkdtemp, rm, readFile, writeFile } = require('node:fs/promises')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { buildSync } = require('esbuild')
const Database = require('better-sqlite3')
const dir = mkdtempSync(join(tmpdir(), 'topic-canvas-test-'))
const electron = join(dir, 'electron.cjs'), bundle = join(dir, 'queue.cjs')
writeFileSync(electron, 'module.exports = {}')
buildSync({ stdin: { contents: "export * from './src/main/features/topics/canvas-queue'; export * from './src/main/features/topics/topic-store'; export * from './src/main/features/workspace/workspace-index'; export * from './src/main/features/workspace/stream-backup'; export * from './src/main/features/whiteboard/canvas-generation-record'", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', alias: { electron }, external: ['better-sqlite3'], outfile: bundle, logLevel: 'silent' })
const { CanvasQueue, writeTopicWorkspace, readTopicWorkspace, changeWorkspaceIndex, readWorkspaceIndex, exportStreamBackup, restoreStreamBackup, newGenerationRecord, saveGenerationRecord, loadGenerationRecord } = require(bundle)
after(() => rm(dir, { recursive: true, force: true }))
const voice = { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 }
const waitFor = async fn => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise(resolve => setTimeout(resolve, 10)) } throw Error('timed out') }
test('旧选题文件完整导入数据库后删除，后续读取数据库', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topic-migration-'))
  const path = join(root, '.post-agents-topics.json')
  const legacy = { version: 1, batches: [], tasks: [{ id: 'task', batchId: 'batch', index: 0, title: '旧任务', status: 'done' }] }
  try {
    const content = JSON.stringify(legacy)
    await writeFile(path, content)
    assert.equal((await readTopicWorkspace(root)).tasks[0].title, '旧任务')
    await writeTopicWorkspace(root, { ...legacy, tasks: [{ ...legacy.tasks[0], title: '新任务' }] })
    assert.equal((await readTopicWorkspace(root)).tasks[0].title, '新任务')
    await assert.rejects(readFile(path), { code: 'ENOENT' })
  } finally { await rm(root, { recursive: true, force: true }) }
})
test('损坏的旧记录不会被当作空数据迁移', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topic-migration-invalid-'))
  const path = join(root, '.post-agents-topics.json')
  try {
    await writeFile(path, '{invalid')
    await assert.rejects(readTopicWorkspace(root))
    await writeFile(path, JSON.stringify({ version: 1, batches: [], tasks: [] }))
    assert.deepEqual((await readTopicWorkspace(root)).tasks, [])
  } finally { await rm(root, { recursive: true, force: true }) }
})
test('无法证明与数据库一致的旧选题文件不会被清理', async () => {
  const source = await mkdtemp(join(tmpdir(), 'topic-cleanup-source-')), root = await mkdtemp(join(tmpdir(), 'topic-cleanup-different-'))
  try {
    await writeTopicWorkspace(source, { version: 1, batches: [], tasks: [{ id: 't', batchId: 'b', index: 0, title: '新数据', status: 'done' }] })
    await copyFile(join(source, '.linggao.sqlite'), join(root, '.linggao.sqlite'))
    const content = JSON.stringify({ version: 1, batches: [], tasks: [{ id: 't', batchId: 'b', index: 0, title: '不同的旧数据', status: 'done' }] })
    const path = join(root, '.post-agents-topics.json'); await writeFile(path, content)
    assert.equal((await readTopicWorkspace(root)).tasks[0].title, '新数据')
    assert.equal(await readFile(path, 'utf8'), content)
  } finally { await rm(source, { recursive: true, force: true }); await rm(root, { recursive: true, force: true }) }
})
test('版本 1 数据库升级后保留原有选题', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topic-schema-upgrade-'))
  try {
    const db = new Database(join(root, '.linggao.sqlite'))
    db.exec("CREATE TABLE migration_state(name TEXT PRIMARY KEY NOT NULL, completed_at TEXT NOT NULL); CREATE TABLE topic_records(kind TEXT NOT NULL, position INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(kind, position)); PRAGMA user_version = 1")
    db.prepare('INSERT INTO migration_state VALUES (?, ?)').run('topics-v1', new Date().toISOString())
    db.prepare('INSERT INTO topic_records VALUES (?, ?, ?)').run('article_task', 0, JSON.stringify({ id: 'old', batchId: 'b', index: 0, title: '旧任务', status: 'done' }))
    db.close()
    assert.equal((await readTopicWorkspace(root)).tasks[0].title, '旧任务')
    await changeWorkspaceIndex(root, { type: 'create', name: '新目录', parentId: null })
    assert.equal((await readWorkspaceIndex(root)).folders[0].name, '新目录')
  } finally { await rm(root, { recursive: true, force: true }) }
})
test('备份并恢复 SQLite 选题数据', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topic-backup-source-'))
  const restored = await mkdtemp(join(tmpdir(), 'topic-backup-restored-'))
  const backup = join(dir, 'topic.postbackup')
  try {
    const data = { version: 1, batches: [], tasks: [{ id: 't', batchId: 'b', index: 0, title: '备份内容', status: 'done' }] }
    await writeTopicWorkspace(root, data)
    const index = await changeWorkspaceIndex(root, { type: 'create', name: '备份目录', parentId: null })
    const record = newGenerationRecord('备份白板', { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 })
    await saveGenerationRecord(root, record)
    await exportStreamBackup(root, backup, { apiUrl: '', model: '', apiKey: '', imageService: 'shared', imageApiUrl: '', imageModel: '', imageApiKey: '' }, '')
    await restoreStreamBackup(backup, '', restored)
    assert.deepEqual(await readTopicWorkspace(restored), data)
    assert.deepEqual(await readWorkspaceIndex(restored), index)
    assert.equal((await loadGenerationRecord(restored, record.id)).topic, '备份白板')
  } finally { await rm(root, { recursive: true, force: true }); await rm(restored, { recursive: true, force: true }) }
})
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
