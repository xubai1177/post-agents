const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } = require('node:fs/promises')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const { buildSync } = require('esbuild')
const Database = require('better-sqlite3')
const output = mkdtempSync(join(tmpdir(), 'canvas-sqlite-bundle-')), bundle = join(output, 'test.cjs')
buildSync({ stdin: { contents: "export * from './src/main/features/whiteboard/canvas-project'; export * from './src/main/features/whiteboard/canvas-generation-record'; export * from './src/main/features/workspace/stream-backup'; export * from './src/main/features/whiteboard/canvas-backup'", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['better-sqlite3'], outfile: bundle, logLevel: 'silent' })
const store = require(bundle)
after(() => rm(output, { recursive: true, force: true }))
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aKsAAAAASUVORK5CYII='
const project = () => ({ version: 1, name: '测试画布', panels: [{ id: randomUUID(), name: '画布', items: [{ id: randomUUID(), kind: 'image', x: 0, y: 0, w: .5, h: .5, color: '#000000', lineWidth: 2, size: 20, text: '', image, duration: 1 }], background: { color: '#ffffff', image, name: '', mode: 'cover', scale: 1, x: .5, y: .5 }, ratio: 'landscape' }], assets: [{ name: '素材', original: image, image, width: 1, height: 1, backgroundRemoved: false }], activePanel: 0, pen: 'pencil' })
test('单个工程备份可恢复画布、图片和配音，并拒绝无效路径', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-backup-source-')), target = await mkdtemp(join(tmpdir(), 'canvas-backup-target-'))
 try {
  const saved = await store.saveCanvasProject(root, null, null, project())
  const voiceDir = join(root, '白板画布工程', `${saved.id}-voice`), name = `${randomUUID()}.wav`, wav = Buffer.alloc(300)
  wav.write('RIFF'); wav.write('WAVE', 8); await mkdir(voiceDir); await writeFile(join(voiceDir, name), wav)
  const db = new Database(join(root, '.linggao.sqlite'))
  db.prepare('INSERT INTO canvas_voice_records(project_id, panel_id, digest, payload) VALUES (?, ?, ?, ?)').run(saved.id, saved.panels[0].id, '', JSON.stringify({ signature: 'a'.repeat(64), audio: name, duration: 1 }))
  db.prepare('INSERT INTO migration_state(name, completed_at) VALUES (?, ?)').run(`canvas-voice-v1:${saved.id}`, new Date().toISOString()); db.close()
  const archive = await store.exportCanvasBackup(root, saved.id), restored = await store.importCanvasBackup(target, archive)
  assert.notEqual(restored.id, saved.id)
  assert.equal((await store.loadCanvasProject(target, restored.id)).assets[0].image, image)
  assert.deepEqual(await readFile(join(target, '白板画布工程', `${restored.id}-voice`, name)), wav)
  const restoredDb = new Database(join(target, '.linggao.sqlite'), { readonly: true })
  assert.equal(restoredDb.prepare('SELECT COUNT(*) AS n FROM canvas_voice_records WHERE project_id = ?').get(restored.id).n, 1); restoredDb.close()
  const broken = JSON.parse(archive.toString()); broken.voices[0].payload = JSON.stringify({ signature: 'a'.repeat(64), audio: '../file.wav', duration: 1 })
  await assert.rejects(store.importCanvasBackup(target, Buffer.from(JSON.stringify(broken))), /配音记录无效/)
  assert.equal((await store.listCanvasProjects(target)).length, 1)
 } finally { await rm(root, { recursive: true, force: true }); await rm(target, { recursive: true, force: true }) }
})
test('画布创作文案和多轮对话写入工作区并可重新读取', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-writing-session-'))
 try {
  const record = store.newGenerationRecord('职场吐槽', { mode: 'local', configId: '', speaker: 'voice', speed: 1 })
  assert.equal(record.writing, null)
  record.analysis = '策划'; record.narration = '手动修改的文案\n保留换行'; record.status = 'stopped'; record.stage = 'storyboard'; record.targetProjectId = randomUUID(); record.targetRevision = 'a'.repeat(64)
  record.writing = { status: 'draft', revision: 3, request: '未发送的修改意见', interrupted: true, history: [{ draft: '第一版', request: '语气自然一点' }, { draft: '第二版', request: '不要说教' }] }
  await store.saveGenerationRecord(root, record)
  const restored = await store.loadGenerationRecord(root, record.id)
  assert.equal(restored.narration, '手动修改的文案\n保留换行')
  assert.deepEqual(restored.writing, record.writing)
  assert.deepEqual((await store.listGenerationRecords(root))[0].writing, record.writing)
  restored.narration = ''; restored.writing.revision++; await store.saveGenerationRecord(root, restored)
  assert.equal((await store.loadGenerationRecord(root, record.id)).narration, '')
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('工程结构入库、图片去重为文件、版本冲突与复制', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-sqlite-work-'))
 try {
  const first = await store.saveCanvasProject(root, null, null, project())
  const files = await readdir(join(root, '白板画布工程', `${first.id}-assets`))
  assert.equal(files.filter(name => name.endsWith('.png')).length, 1)
  const db = new Database(join(root, '.linggao.sqlite'), { readonly: true })
  const row = db.prepare('SELECT payload FROM canvas_projects WHERE id = ?').get(first.id); db.close()
  assert.ok(!row.payload.includes('data:image/'))
  assert.deepEqual(await store.canvasProjectThumbnail(root, first.id), Buffer.from(image.split(',')[1], 'base64'))
  assert.equal((await store.loadCanvasProject(root, first.id)).panels[0].items[0].image, image)
  const updated = await store.saveCanvasProject(root, first.id, first.revision, { ...first, name: '更新' })
  await assert.rejects(store.saveCanvasProject(root, first.id, first.revision, first), /外部修改/)
  assert.equal((await store.listCanvasProjects(root))[0].name, '更新')
  const copy = await store.duplicateCanvasProject(root, first.id)
  assert.equal((await store.loadCanvasProject(root, copy.id)).assets[0].image, image)
  assert.equal((await store.loadCanvasProject(root, first.id)).revision, updated.revision)
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('旧工程迁移校验后删除旧文件，损坏时保留并可修复重试', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-sqlite-legacy-'))
 try {
  const id = randomUUID(), dir = join(root, '白板画布工程'), path = join(dir, `${id}.json`)
  await mkdir(dir); await writeFile(path, '{invalid')
  assert.deepEqual(await store.listCanvasProjects(root), [])
  assert.ok(store.canvasProjectMigrationWarnings(root).includes(`${id}.json`))
  assert.equal(await readFile(path, 'utf8'), '{invalid')
  const content = JSON.stringify({ ...project(), id, revision: randomUUID(), updatedAt: new Date().toISOString() })
  await writeFile(path, content)
  assert.equal((await store.listCanvasProjects(root))[0].id, id)
  assert.equal((await store.loadCanvasProject(root, id)).panels[0].background.image, image)
  await assert.rejects(readFile(path), { code: 'ENOENT' })
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('损坏旧工程不阻止其他工程迁移和重试', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-partial-migrate-'))
 try {
  const goodId = randomUUID(), badId = randomUUID(), dir = join(root, '白板画布工程')
  await mkdir(dir)
  await writeFile(join(dir, `${goodId}.json`), JSON.stringify({ ...project(), id: goodId, revision: randomUUID(), updatedAt: new Date().toISOString() }))
  await writeFile(join(dir, `${badId}.json`), '{invalid')
  assert.deepEqual((await store.listCanvasProjects(root)).map(item => item.id), [goodId])
  assert.deepEqual(store.canvasProjectMigrationWarnings(root), [`${badId}.json`])
  assert.equal((await store.loadCanvasProject(root, goodId)).name, '测试画布')
  assert.equal(await readFile(join(dir, `${badId}.json`), 'utf8'), '{invalid')
  await writeFile(join(dir, `${badId}.json`), JSON.stringify({ ...project(), id: badId, revision: randomUUID(), updatedAt: new Date().toISOString() }))
  assert.equal((await store.listCanvasProjects(root)).length, 2)
  assert.deepEqual(store.canvasProjectMigrationWarnings(root), [])
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('生成状态可恢复且记录日志文件', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-sqlite-log-'))
 try {
  const record = store.newGenerationRecord('主题', { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 })
  await store.saveGenerationRecord(root, record); record.status = 'stopped'; await store.saveGenerationRecord(root, record)
  assert.equal((await store.loadGenerationRecord(root, record.id)).status, 'stopped')
  const lines = (await readFile(join(root, '白板生成记录', `${record.id}.log`), 'utf8')).trim().split('\n').map(JSON.parse)
  assert.deepEqual(lines.map(line => line.status), ['running', 'stopped'])
  assert.equal(lines[0].changes.topic, '主题')
  assert.equal(lines[1].record, undefined)
  assert.equal(lines[1].changes, undefined)
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('删除工程保留回收站内容且不影响其他工程', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-sqlite-delete-'))
 const trashDir = await mkdtemp(join(tmpdir(), 'canvas-sqlite-trash-'))
 try {
  const first = await store.saveCanvasProject(root, null, null, project())
  const second = await store.duplicateCanvasProject(root, first.id)
  let count = 0
  await store.deleteCanvasProject(root, first.id, async path => rename(path, join(trashDir, String(count++))))
  await assert.rejects(store.loadCanvasProject(root, first.id), /不存在/)
  assert.equal((await store.loadCanvasProject(root, second.id)).assets[0].image, image)
  const saved = JSON.parse(await readFile(join(trashDir, '0'), 'utf8'))
  assert.equal(saved.assets[0].image, image)
 } finally { await rm(root, { recursive: true, force: true }); await rm(trashDir, { recursive: true, force: true }) }
})
test('工程删除期间的临时恢复文件不会被误判为恢复冲突', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-trash-inflight-'))
 try {
  const first = await store.saveCanvasProject(root, null, null, project())
  await store.withCanvasProjectLock(root, first.id, async () => {
   const path = join(root, '白板画布工程', `.deleted-${first.id}-${randomUUID()}.json`)
   await writeFile(path, JSON.stringify({ ...first, revision: randomUUID(), voiceRecords: [] }))
   await store.listCanvasProjects(root)
   assert.deepEqual(store.canvasProjectMigrationWarnings(root), [])
   await rm(path)
  })
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('备份恢复工程图片和生成日志', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-sqlite-backup-source-'))
 const restored = await mkdtemp(join(tmpdir(), 'canvas-sqlite-backup-restored-'))
 const backup = join(output, `${randomUUID()}.backup`)
 try {
  const saved = await store.saveCanvasProject(root, null, null, project())
  const record = store.newGenerationRecord('备份记录', { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 })
  await store.saveGenerationRecord(root, record)
  await store.exportStreamBackup(root, backup, { apiUrl: '', model: '', apiKey: '', imageService: 'shared', imageApiUrl: '', imageModel: '', imageApiKey: '' }, '')
  await store.restoreStreamBackup(backup, '', restored)
  assert.equal((await store.loadCanvasProject(restored, saved.id)).assets[0].image, image)
  assert.equal((await store.loadGenerationRecord(restored, record.id)).topic, '备份记录')
  assert.match(await readFile(join(restored, '白板生成记录', `${record.id}.log`), 'utf8'), /备份记录/)
 } finally { await rm(root, { recursive: true, force: true }); await rm(restored, { recursive: true, force: true }) }
})
test('工程图片缺失时备份失败且不会留下不完整备份', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-sqlite-missing-'))
 const backup = join(output, `${randomUUID()}.backup`)
 try {
  const saved = await store.saveCanvasProject(root, null, null, project())
  await rm(join(root, '白板画布工程', `${saved.id}-assets`), { recursive: true })
  await assert.rejects(store.exportStreamBackup(root, backup, { apiUrl: '', model: '', apiKey: '', imageService: 'shared', imageApiUrl: '', imageModel: '', imageApiKey: '' }, ''), /素材缺失/)
  await assert.rejects(readFile(backup), { code: 'ENOENT' })
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('图片缺失时可打开和保存其他改动，原引用保留且不能伪造引用', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-missing-recovery-'))
 try {
  const saved = await store.saveCanvasProject(root, null, null, project())
  await rm(join(root, '白板画布工程', `${saved.id}-assets`), { recursive: true })
  const missing = await store.loadCanvasProject(root, saved.id)
  assert.equal(await store.canvasProjectThumbnail(root, saved.id), null)
  const reference = missing.panels[0].items[0].image
  assert.match(reference, /^asset:[a-f0-9]{64}$/)
  assert.equal(missing.assets[0].image, reference)
  const updated = await store.saveCanvasProject(root, saved.id, missing.revision, { ...missing, name: '继续编辑' })
  const reopened = await store.loadCanvasProject(root, saved.id)
  assert.equal(reopened.name, '继续编辑')
  assert.equal(reopened.panels[0].items[0].image, reference)
  const forged = structuredClone(reopened); forged.assets[0].image = `asset:${'f'.repeat(64)}`
  await assert.rejects(store.saveCanvasProject(root, saved.id, updated.revision, forged), /引用无效/)
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('配音索引引用的音频缺失时备份失败', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-sqlite-missing-voice-'))
 const backup = join(output, `${randomUUID()}.backup`)
 try {
  const saved = await store.saveCanvasProject(root, null, null, project())
  const voiceDir = join(root, '白板画布工程', `${saved.id}-voice`)
  await mkdir(voiceDir)
  await writeFile(join(voiceDir, `${randomUUID()}.json`), JSON.stringify({ audio: `${randomUUID()}.wav` }))
  await assert.rejects(store.exportStreamBackup(root, backup, { apiUrl: '', model: '', apiKey: '', imageService: 'shared', imageApiUrl: '', imageModel: '', imageApiKey: '' }, ''), /素材缺失/)
  await assert.rejects(readFile(backup), { code: 'ENOENT' })
 } finally { await rm(root, { recursive: true, force: true }) }
})
test('备份期间发生迁移时拒绝可能不完整的备份', async () => {
 const root = await mkdtemp(join(tmpdir(), 'canvas-backup-migration-race-'))
 const backup = join(output, `${randomUUID()}.backup`)
 try {
  await store.listCanvasProjects(root)
  let changed = false
  await assert.rejects(store.exportStreamBackup(root, backup, { apiUrl: '', model: '', apiKey: '', imageService: 'shared', imageApiUrl: '', imageModel: '', imageApiKey: '' }, '', progress => {
   if (progress.phase !== 'writing' || changed) return
   changed = true
   const db = new Database(join(root, '.linggao.sqlite'))
   try { db.prepare('INSERT INTO migration_state(name, completed_at) VALUES (?, ?)').run('simulated-migration', new Date().toISOString()) } finally { db.close() }
  }), /数据发生迁移/)
  await assert.rejects(readFile(backup), { code: 'ENOENT' })
 } finally { await rm(root, { recursive: true, force: true }) }
})
